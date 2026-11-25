import "server-only";
import type { OrderType, Prisma } from "@prisma/client";
import { allocateCents } from "@/domain/money/allocate";
import { Dec, ZERO } from "@/domain/money/decimal";
import { computeOrder, PricingError, type DiscountInput, type LineInput } from "@/domain/pricing/computeOrder";
import type { Permission } from "@/domain/rbac/permissions";
import { dec, money } from "../context";
import type { Tx } from "../db";
import { AppError } from "../errors";
import { enabledModules } from "./modules";

export interface CartLineInput {
  productId: string;
  quantity: string;
  modifierIds?: string[];
  priceOverride?: { unitPrice: string; reason: string } | null;
  lineDiscount?: DiscountInput | null;
  serials?: string[];
  note?: string | null;
}

export interface ScPwdBeneficiary {
  type: "SENIOR_CITIZEN" | "PWD";
  name: string;
  idNo: string;
  tin?: string | null;
}

export interface CartInput {
  orderType: OrderType;
  tableId?: string | null;
  customerId?: string | null;
  guestCount?: number;
  scPwd?: { beneficiaries: ScPwdBeneficiary[] } | null;
  orderDiscount?: (DiscountInput & { reason: string }) | null;
  lines: CartLineInput[];
  note?: string | null;
}

/** Permissions a cart needs beyond order.create (checked with optional manager override). */
export function permissionsForCart(cart: CartInput): Permission[] {
  const out: Permission[] = ["order.create"];
  if (cart.lines.some((l) => l.lineDiscount)) out.push("order.discount.line");
  if (cart.orderDiscount) out.push("order.discount.order");
  if (cart.scPwd?.beneficiaries.length) out.push("order.discount.scpwd");
  if (cart.lines.some((l) => l.priceOverride)) out.push("order.price_override");
  return out;
}

export interface BuiltCart {
  priceMode: "VAT_INCLUSIVE" | "VAT_EXCLUSIVE";
  vatRate: string;
  guestCount: number;
  scPwdCount: number;
  totals: {
    grossAmount: string;
    discountTotal: string;
    scPwdDiscountTotal: string;
    vatExemptionTotal: string;
    vatableSales: string;
    vatAmount: string;
    vatExemptSales: string;
    zeroRatedSales: string;
    totalAmount: string;
  };
  lines: Prisma.OrderLineItemCreateWithoutOrderInput[];
  discounts: (Omit<Prisma.OrderDiscountCreateManyInput, "orderId"> & { lineNo?: number })[];
  /** Serials to RESERVE (link to the line) on insert; marked SOLD at completion. */
  serialsByLineNo: Map<number, string[]>;
  tableId: string | null;
  customerId: string | null;
}

const MAX_LINES = 500;

/**
 * Validate a cart against the live catalog and module config, then price it with the
 * pure engine. Everything persisted is a SNAPSHOT (names, prices, tax types).
 */
export async function buildCart(
  tx: Tx,
  args: { tenantId: string; branchId: string; cart: CartInput; approverStaffId: string | null; reuseOrderId?: string | null },
): Promise<BuiltCart> {
  const { cart, tenantId } = args;
  if (!cart.lines.length) throw new AppError("BAD_REQUEST", "Cart is empty");
  if (cart.lines.length > MAX_LINES) throw new AppError("BAD_REQUEST", "Too many lines");

  const modules = await enabledModules(tx, tenantId);
  const settings = await tx.tenantSettings.findUniqueOrThrow({ where: { tenantId } });

  // ---- module-gated inputs ----
  if (cart.tableId && !modules.has("TABLE_MANAGEMENT")) throw new AppError("MODULE_DISABLED", "Table management is off", { module: "TABLE_MANAGEMENT" });
  if (cart.customerId && !modules.has("CUSTOMERS")) throw new AppError("MODULE_DISABLED", "Customers module is off", { module: "CUSTOMERS" });
  if (cart.lines.some((l) => l.modifierIds?.length) && !modules.has("MODIFIERS")) throw new AppError("MODULE_DISABLED", "Modifiers are off", { module: "MODIFIERS" });

  if (cart.tableId) {
    const table = await tx.diningTable.findFirst({ where: { id: cart.tableId, tenantId, branchId: args.branchId } });
    if (!table) throw new AppError("NOT_FOUND", "Table not found");
  }
  if (cart.customerId) {
    const c = await tx.customer.findFirst({ where: { id: cart.customerId, tenantId }, select: { id: true } });
    if (!c) throw new AppError("NOT_FOUND", "Customer not found");
  }

  // ---- SC/PWD ----
  const beneficiaries = cart.scPwd?.beneficiaries ?? [];
  for (const b of beneficiaries) {
    if (!b.name.trim() || !b.idNo.trim()) throw new AppError("BAD_REQUEST", "SC/PWD name and ID number are required");
  }
  const scPwdCount = beneficiaries.length;
  const guestCount = cart.guestCount ?? Math.max(1, scPwdCount);
  if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount < scPwdCount) {
    throw new AppError("BAD_REQUEST", "guestCount must be a whole number ≥ number of SC/PWD beneficiaries");
  }

  // ---- catalog ----
  const productIds = [...new Set(cart.lines.map((l) => l.productId))];
  const products = await tx.product.findMany({
    where: { id: { in: productIds }, tenantId, isActive: true, isSellable: true },
    include: { modifierGroups: { include: { modifierGroup: { include: { modifiers: { where: { isActive: true } } } } } } },
  });
  const byId = new Map(products.map((p) => [p.id, p]));

  const serialsByLineNo = new Map<number, string[]>();
  const engineLines: LineInput[] = [];
  const snapshots: { line: CartLineInput; product: (typeof products)[number]; unitPrice: Dec; mods: { modifierId: string; groupName: string; name: string; priceDelta: Dec }[] }[] = [];

  for (const [i, line] of cart.lines.entries()) {
    const product = byId.get(line.productId);
    if (!product) throw new AppError("NOT_FOUND", `Line ${i + 1}: product unavailable`);
    let qty: Dec;
    try {
      qty = new Dec(line.quantity);
    } catch {
      throw new AppError("BAD_REQUEST", `Line ${i + 1}: invalid quantity`);
    }
    if (!qty.greaterThan(0) || qty.decimalPlaces() > 3) throw new AppError("BAD_REQUEST", `Line ${i + 1}: quantity must be > 0 with ≤ 3 decimals`);

    // Modifiers: must belong to a group attached to this product; enforce min/max per group.
    const mods: { modifierId: string; groupName: string; name: string; priceDelta: Dec }[] = [];
    const selected = new Set(line.modifierIds ?? []);
    if (selected.size !== (line.modifierIds ?? []).length) throw new AppError("BAD_REQUEST", `Line ${i + 1}: duplicate modifier`);
    let matched = 0;
    if (modules.has("MODIFIERS")) {
      for (const link of product.modifierGroups) {
        const g = link.modifierGroup;
        if (!g.isActive) continue;
        const picked = g.modifiers.filter((m) => selected.has(m.id));
        if (picked.length < g.minSelect || picked.length > g.maxSelect) {
          throw new AppError("BAD_REQUEST", `Line ${i + 1}: choose ${g.minSelect}–${g.maxSelect} from "${g.name}"`);
        }
        for (const m of picked) mods.push({ modifierId: m.id, groupName: g.name, name: m.name, priceDelta: dec(m.priceDelta) });
        matched += picked.length;
      }
    }
    if (matched !== selected.size) throw new AppError("BAD_REQUEST", `Line ${i + 1}: modifier not available for this product`);

    // Price override
    let unitPrice = dec(product.price);
    if (line.priceOverride) {
      const p = new Dec(line.priceOverride.unitPrice);
      if (p.isNegative() || p.decimalPlaces() > 4) throw new AppError("BAD_REQUEST", `Line ${i + 1}: invalid override price`);
      if (!line.priceOverride.reason.trim()) throw new AppError("BAD_REQUEST", `Line ${i + 1}: override reason required`);
      unitPrice = p;
    }

    // Serials
    if (product.requiresSerial && modules.has("SERIAL_TRACKING")) {
      const serials = line.serials ?? [];
      if (!qty.isInteger() || serials.length !== qty.toNumber() || new Set(serials).size !== serials.length) {
        throw new AppError("BAD_REQUEST", `Line ${i + 1}: scan exactly ${qty.toString()} unique serial number(s)`);
      }
      // Available = in stock here and not reserved by another open order (re-checked under lock on insert).
      const found = await tx.serialNumber.count({
        where: {
          tenantId,
          productId: product.id,
          branchId: args.branchId,
          serial: { in: serials },
          status: "IN_STOCK",
          OR: [{ orderLineId: null }, ...(args.reuseOrderId ? [{ orderLine: { orderId: args.reuseOrderId } }] : [])],
        },
      });
      if (found !== serials.length) throw new AppError("CONFLICT", `Line ${i + 1}: serial not available at this branch`);
      serialsByLineNo.set(i + 1, serials);
    }

    const modsTotal = mods.reduce((a, m) => a.plus(m.priceDelta), ZERO);
    engineLines.push({
      unitPrice,
      quantity: qty,
      modifiersUnitTotal: modsTotal,
      taxType: product.taxType,
      scPwdEligible: product.scPwdEligible,
      ...(line.lineDiscount ? { lineDiscount: line.lineDiscount } : {}),
    });
    snapshots.push({ line, product, unitPrice, mods });
  }

  // Serial uniqueness across lines
  const allSerials = [...serialsByLineNo.values()].flat();
  if (new Set(allSerials).size !== allSerials.length) throw new AppError("BAD_REQUEST", "Same serial scanned twice");

  let priced;
  try {
    priced = computeOrder({
      priceMode: settings.priceMode,
      vatRate: dec(settings.vatRate),
      lines: engineLines,
      ...(cart.orderDiscount ? { orderDiscount: { kind: cart.orderDiscount.kind, value: cart.orderDiscount.value } as DiscountInput } : {}),
      ...(scPwdCount > 0 ? { scPwd: { qualifiedCount: scPwdCount, guestCount, rate: dec(settings.scPwdDiscountRate) } } : {}),
    });
  } catch (e) {
    if (e instanceof PricingError) throw new AppError("BAD_REQUEST", e.message);
    throw e;
  }

  const lines: Prisma.OrderLineItemCreateWithoutOrderInput[] = snapshots.map((s, i) => {
    const r = priced.lines[i]!;
    return {
      lineNo: i + 1,
      product: { connect: { id: s.product.id } },
      productName: s.product.name,
      sku: s.product.sku,
      taxType: s.product.taxType,
      scPwdEligible: s.product.scPwdEligible,
      unitPrice: s.unitPrice.toFixed(4),
      originalUnitPrice: dec(s.product.price).toFixed(4),
      modifiersUnitTotal: s.mods.reduce((a, m) => a.plus(m.priceDelta), ZERO).toFixed(4),
      quantity: new Dec(s.line.quantity).toFixed(3),
      grossAmount: money(r.grossAmount),
      discountAmount: money(r.discountAmount),
      scPwdDiscount: money(r.scPwdDiscount),
      vatExemption: money(r.vatExemption),
      vatableSales: money(r.vatableSales),
      vatAmount: money(r.vatAmount),
      vatExemptSales: money(r.vatExemptSales),
      zeroRatedSales: money(r.zeroRatedSales),
      lineTotal: money(r.lineTotal),
      priceOverrideReason: s.line.priceOverride?.reason ?? null,
      ...(s.line.priceOverride && args.approverStaffId ? { priceOverrideApprovedBy: { connect: { id: args.approverStaffId } } } : {}),
      note: s.line.note ?? null,
      modifiers: {
        create: s.mods.map((m) => ({ modifier: { connect: { id: m.modifierId } }, groupName: m.groupName, name: m.name, priceDelta: m.priceDelta.toFixed(4) })),
      },
    };
  });

  // ---- discount audit rows ----
  // lineNo is resolved to a line id after insert (see orders.ts).
  const discounts: (Omit<Prisma.OrderDiscountCreateManyInput, "orderId"> & { lineNo?: number })[] = [];
  for (const [i, s] of snapshots.entries()) {
    if (s.line.lineDiscount) {
      discounts.push({
        scope: "LINE",
        lineNo: i + 1,
        kind: s.line.lineDiscount.kind,
        value: new Dec(s.line.lineDiscount.value).toFixed(4),
        amount: money(priced.lines[i]!.lineDiscountAmount),
        approvedById: args.approverStaffId,
      });
    }
  }
  if (cart.orderDiscount) {
    discounts.push({
      scope: "ORDER",
      kind: cart.orderDiscount.kind,
      value: new Dec(cart.orderDiscount.value).toFixed(4),
      amount: money(priced.lines.reduce((a, l) => a.plus(l.orderDiscountAmount), ZERO)),
      reason: cart.orderDiscount.reason,
      approvedById: args.approverStaffId,
    });
  }
  if (beneficiaries.length) {
    const split = allocateCents(priced.scPwdDiscountTotal, beneficiaries.map(() => new Dec(1)), false);
    beneficiaries.forEach((b, i) => {
      discounts.push({
        scope: b.type,
        kind: "PERCENT",
        value: dec(settings.scPwdDiscountRate).toFixed(4),
        amount: money(split[i]!),
        beneficiaryName: b.name.trim(),
        beneficiaryIdNo: b.idNo.trim(),
        beneficiaryTin: b.tin?.trim() || null,
        approvedById: args.approverStaffId,
      });
    });
  }

  return {
    priceMode: settings.priceMode,
    vatRate: dec(settings.vatRate).toFixed(4),
    guestCount,
    scPwdCount,
    totals: {
      grossAmount: money(priced.grossAmount),
      discountTotal: money(priced.discountTotal),
      scPwdDiscountTotal: money(priced.scPwdDiscountTotal),
      vatExemptionTotal: money(priced.vatExemptionTotal),
      vatableSales: money(priced.vatableSales),
      vatAmount: money(priced.vatAmount),
      vatExemptSales: money(priced.vatExemptSales),
      zeroRatedSales: money(priced.zeroRatedSales),
      totalAmount: money(priced.totalAmount),
    },
    lines,
    discounts,
    serialsByLineNo,
    tableId: cart.tableId ?? null,
    customerId: cart.customerId ?? null,
  };
}
