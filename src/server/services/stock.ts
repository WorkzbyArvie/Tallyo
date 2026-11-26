import "server-only";
import type { StockMovementType } from "@prisma/client";
import { Dec, ZERO } from "@/domain/money/decimal";
import { auditFrom, logActivity } from "../audit";
import { dec, type BackOfficeContext, type OverrideInput, type StaffContext } from "../context";
import type { Tx } from "../db";
import { AppError } from "../errors";
import { withIdempotency } from "../idempotency";
import { authorize, requirePermission } from "./auth";
import { requireModule } from "./modules";

export interface StockMovement {
  productId: string;
  /** Signed, base unit. Negative removes stock. */
  delta: Dec;
  movementType: StockMovementType;
  orderId?: string | null;
  orderLineId?: string | null;
  refundId?: string | null;
  transferId?: string | null;
  reasonCode?: string | null;
  note?: string | null;
  unitCost?: string | null;
  idempotencyKey?: string | null;
}

/**
 * The ONLY writer of stock. Inside the caller's transaction:
 *  1. ensure StockLevel rows exist,
 *  2. lock them in deterministic (productId) order — prevents deadlocks between checkouts,
 *  3. validate non-negative (unless allowed), 4. append ledger rows with running balance,
 *  5. update the projection.
 */
export async function applyStockMovements(
  tx: Tx,
  args: {
    tenantId: string;
    branchId: string;
    createdById: string | null;
    approvedById?: string | null;
    allowNegative: boolean;
    movements: readonly StockMovement[];
  },
): Promise<void> {
  const movements = args.movements.filter((m) => !m.delta.isZero());
  if (movements.length === 0) return;
  const productIds = [...new Set(movements.map((m) => m.productId))].sort();

  for (const productId of productIds) {
    await tx.$executeRaw`
      INSERT INTO "StockLevel" ("id","tenantId","branchId","productId","quantity","updatedAt")
      VALUES (gen_random_uuid(), ${args.tenantId}::uuid, ${args.branchId}::uuid, ${productId}::uuid, 0, now())
      ON CONFLICT ("branchId","productId") DO NOTHING`;
  }

  const locked = await tx.$queryRaw<{ productId: string; quantity: string }[]>`
    SELECT "productId"::text AS "productId", "quantity"::text AS "quantity"
    FROM "StockLevel"
    WHERE "branchId" = ${args.branchId}::uuid AND "productId" = ANY(${productIds}::uuid[])
    ORDER BY "productId"
    FOR UPDATE`;
  const balances = new Map(locked.map((r) => [r.productId, new Dec(r.quantity)]));

  const shortages: { productId: string; available: string; requested: string }[] = [];
  const rows = [];
  for (const m of [...movements].sort((a, b) => a.productId.localeCompare(b.productId))) {
    const before = balances.get(m.productId) ?? ZERO;
    const after = before.plus(m.delta);
    if (m.delta.isNegative() && after.isNegative() && !args.allowNegative) {
      shortages.push({ productId: m.productId, available: before.toFixed(3), requested: m.delta.neg().toFixed(3) });
    }
    balances.set(m.productId, after);
    rows.push({
      tenantId: args.tenantId,
      branchId: args.branchId,
      productId: m.productId,
      movementType: m.movementType,
      quantityDelta: m.delta.toFixed(3),
      balanceAfter: after.toFixed(3),
      unitCost: m.unitCost ?? null,
      reasonCode: m.reasonCode ?? null,
      note: m.note ?? null,
      orderId: m.orderId ?? null,
      orderLineId: m.orderLineId ?? null,
      refundId: m.refundId ?? null,
      transferId: m.transferId ?? null,
      createdById: args.createdById,
      approvedById: args.approvedById ?? null,
      idempotencyKey: m.idempotencyKey ?? null,
    });
  }
  if (shortages.length) throw new AppError("INSUFFICIENT_STOCK", "Not enough stock", { shortages });

  await tx.stockLedgerEntry.createMany({ data: rows });
  for (const productId of productIds) {
    await tx.stockLevel.update({
      where: { branchId_productId: { branchId: args.branchId, productId } },
      data: { quantity: balances.get(productId)!.toFixed(3) },
    });
  }
}

const ADJUST_TYPES = ["RESTOCK", "SPOILAGE", "ADJUSTMENT"] as const;

/**
 * Manual stock change from the terminal/back-office: restock, spoilage, or a count
 * adjustment (set to `countedQuantity`). Restricted: needs stock.adjust or manager PIN.
 */
export async function adjustStock(
  ctx: StaffContext | (BackOfficeContext & { branchId: string }),
  input: {
    idempotencyKey: string;
    productId: string;
    type: (typeof ADJUST_TYPES)[number];
    /** For RESTOCK/SPOILAGE: positive quantity. For ADJUSTMENT: the counted on-hand quantity. */
    quantity: string;
    reasonCode: string;
    note?: string | null;
    unitCost?: string | null;
    override?: OverrideInput | null;
  },
) {
  if (!ADJUST_TYPES.includes(input.type)) throw new AppError("BAD_REQUEST", "Invalid adjustment type");
  const qty = new Dec(input.quantity);
  if (qty.isNegative() || (input.type !== "ADJUSTMENT" && qty.isZero())) throw new AppError("BAD_REQUEST", "Quantity must be positive");
  if (!input.reasonCode.trim()) throw new AppError("BAD_REQUEST", "Reason is required");

  // Register: manager PIN override allowed. Back-office: the signed-in user acts as themselves.
  let approverId: string | null = null;
  if (ctx.terminalId) approverId = await authorize(ctx as StaffContext, "stock.adjust", input.override);
  else requirePermission(ctx, "stock.adjust");
  const { override: _o, ...request } = input;

  return (
    await withIdempotency({ tenantId: ctx.tenantId, key: input.idempotencyKey, scope: "stock.adjust", request }, async (tx) => {
      await requireModule(tx, ctx.tenantId, "INVENTORY");
      const product = await tx.product.findFirst({ where: { id: input.productId, tenantId: ctx.tenantId }, select: { id: true, trackStock: true } });
      if (!product) throw new AppError("NOT_FOUND", "Product not found");
      if (!product.trackStock) throw new AppError("BAD_REQUEST", "Product does not track stock");

      let delta: Dec;
      if (input.type === "ADJUSTMENT") {
        // Lock first so the delta is computed against the current balance
        // (applyStockMovements re-locks the same row; same transaction, no wait).
        await tx.$executeRaw`
          INSERT INTO "StockLevel" ("id","tenantId","branchId","productId","quantity","updatedAt")
          VALUES (gen_random_uuid(), ${ctx.tenantId}::uuid, ${ctx.branchId}::uuid, ${product.id}::uuid, 0, now())
          ON CONFLICT ("branchId","productId") DO NOTHING`;
        const [row] = await tx.$queryRaw<{ quantity: string }[]>`
          SELECT "quantity"::text AS "quantity" FROM "StockLevel"
          WHERE "branchId" = ${ctx.branchId}::uuid AND "productId" = ${product.id}::uuid FOR UPDATE`;
        delta = qty.minus(new Dec(row?.quantity ?? "0"));
      } else {
        delta = input.type === "RESTOCK" ? qty : qty.neg();
      }

      await applyStockMovements(tx, {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        createdById: ctx.staffId,
        approvedById: approverId,
        allowNegative: input.type === "ADJUSTMENT",
        movements: [{ productId: product.id, delta, movementType: input.type, reasonCode: input.reasonCode, note: input.note ?? null, unitCost: input.unitCost ?? null, idempotencyKey: input.idempotencyKey }],
      });
      await logActivity(tx, {
        ...auditFrom(ctx),
        approverStaffId: approverId,
        actionType: "STOCK_ADJUSTED",
        entityType: "Product",
        entityId: product.id,
        metadata: { type: input.type, quantity: input.quantity, delta: delta.toFixed(3), reasonCode: input.reasonCode },
      });
      return { productId: product.id, delta: delta.toFixed(3) };
    })
  ).result as { productId: string; delta: string };
}

/** Current on-hand for a set of products in a branch (base units, as strings). */
export async function stockOnHand(tx: Tx, branchId: string, productIds: string[]): Promise<Map<string, Dec>> {
  const rows = await tx.stockLevel.findMany({ where: { branchId, productId: { in: productIds } }, select: { productId: true, quantity: true } });
  return new Map(rows.map((r) => [r.productId, dec(r.quantity)]));
}
