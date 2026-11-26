import "server-only";
import { randomUUID } from "node:crypto";
import type { OrderStatus } from "@prisma/client";
import { Dec, ZERO, round2 } from "@/domain/money/decimal";
import { applyCashTender, proportionalRefund } from "@/domain/pricing/settlement";
import { expandDeductions, type ProductStockInfo } from "@/domain/stock/deductions";
import { auditFrom, logActivity } from "../audit";
import { dec, money, type OverrideInput, type StaffContext } from "../context";
import { prisma, TX_OPTS, type Tx } from "../db";
import { AppError } from "../errors";
import { assertUuid, serialize, toJsonSafe, withIdempotency } from "../idempotency";
import { log } from "../log";
import type { GatewayMethod } from "../payments/gateway";
import { authorize } from "./auth";
import { buildCart, permissionsForCart, type BuiltCart, type CartInput } from "./cart";
import { enabledModules, requireModule } from "./modules";
import { applyStockMovements, type StockMovement } from "./stock";

const EDITABLE: OrderStatus[] = ["OPEN", "PARKED"];
const PAYABLE: OrderStatus[] = ["OPEN", "PARKED", "PARTIALLY_PAID"];
const SETTLING = ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] as const;

// ---------------------------------------------------------------------------
// Shared guards
// ---------------------------------------------------------------------------

/** Register preconditions: open shift (if shifts on) and clocked-in staff (if required). */
export async function requireRegister(tx: Tx, ctx: StaffContext): Promise<{ shiftId: string | null }> {
  const modules = await enabledModules(tx, ctx.tenantId);
  const settings = await tx.tenantSettings.findUniqueOrThrow({ where: { tenantId: ctx.tenantId }, select: { requireClockInForRegister: true } });
  if (settings.requireClockInForRegister && modules.has("ATTENDANCE")) {
    const open = await tx.staffAttendance.findFirst({ where: { tenantId: ctx.tenantId, staffId: ctx.staffId, status: { not: "CLOCKED_OUT" } }, select: { id: true } });
    if (!open) throw new AppError("FORBIDDEN", "Clock in before using the register", { requiresClockIn: true });
  }
  if (!modules.has("SHIFT_MANAGEMENT")) return { shiftId: null };
  const shift = await tx.shift.findFirst({ where: { terminalId: ctx.terminalId, status: "OPEN" }, select: { id: true } });
  if (!shift) throw new AppError("INVALID_STATE", "Open a shift first", { requiresShift: true });
  return { shiftId: shift.id };
}

async function lockOrder(tx: Tx, ctx: { tenantId: string }, orderId: string) {
  assertUuid(orderId, "orderId");
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Order" WHERE "id" = ${orderId}::uuid AND "tenantId" = ${ctx.tenantId}::uuid FOR UPDATE`;
  if (!locked.length) throw new AppError("NOT_FOUND", "Order not found");
  return tx.order.findUniqueOrThrow({ where: { id: orderId } });
}

async function authorizeAll(ctx: StaffContext, perms: readonly Parameters<typeof authorize>[1][], override?: OverrideInput | null) {
  let approver: string | null = null;
  for (const p of perms) {
    const a = await authorize(ctx, p, override);
    approver = approver ?? a;
  }
  return approver;
}

// ---------------------------------------------------------------------------
// DTO
// ---------------------------------------------------------------------------

export async function orderDto(tx: Tx, orderId: string) {
  const o = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    include: {
      lines: { orderBy: { lineNo: "asc" }, include: { modifiers: true, serials: { select: { serial: true } } } },
      discounts: true,
      payments: { orderBy: { createdAt: "asc" } },
    },
  });
  const due = Dec.max(ZERO, dec(o.totalAmount).minus(dec(o.amountPaid)));
  return toJsonSafe({ ...o, amountDue: money(due) }) as Record<string, unknown> & { id: string; status: OrderStatus; amountDue: string };
}

// ---------------------------------------------------------------------------
// Cart persistence
// ---------------------------------------------------------------------------

async function persistCart(tx: Tx, ctx: StaffContext, orderId: string, built: BuiltCart): Promise<void> {
  const lineIdByNo = new Map<number, string>();
  for (const line of built.lines) {
    const created = await tx.orderLineItem.create({ data: { ...line, order: { connect: { id: orderId } } }, select: { id: true, lineNo: true } });
    lineIdByNo.set(created.lineNo, created.id);
  }
  for (const [lineNo, serials] of built.serialsByLineNo) {
    const lineId = lineIdByNo.get(lineNo)!;
    const res = await tx.serialNumber.updateMany({
      where: { tenantId: ctx.tenantId, branchId: ctx.branchId, serial: { in: serials }, status: "IN_STOCK", orderLineId: null },
      data: { orderLineId: lineId },
    });
    if (res.count !== serials.length) throw new AppError("CONFLICT", "A serial number was just taken by another order");
  }
  if (built.discounts.length) {
    await tx.orderDiscount.createMany({
      data: built.discounts.map(({ lineNo, ...d }) => ({ ...d, orderId, lineId: lineNo ? lineIdByNo.get(lineNo)! : null })),
    });
  }
}

function orderTotalsData(built: BuiltCart) {
  return {
    ...built.totals,
    priceMode: built.priceMode,
    vatRate: built.vatRate,
    guestCount: built.guestCount,
    scPwdCount: built.scPwdCount,
    tableId: built.tableId,
    customerId: built.customerId,
  };
}

async function logCartExtras(tx: Tx, ctx: StaffContext, orderId: string, shiftId: string | null, cart: CartInput, approver: string | null) {
  if (cart.lines.some((l) => l.priceOverride)) {
    await logActivity(tx, {
      ...auditFrom(ctx),
      shiftId,
      approverStaffId: approver,
      actionType: "PRICE_OVERRIDE",
      entityType: "Order",
      entityId: orderId,
      metadata: { lines: cart.lines.flatMap((l, i) => (l.priceOverride ? [{ lineNo: i + 1, productId: l.productId, unitPrice: l.priceOverride.unitPrice, reason: l.priceOverride.reason }] : [])) },
    });
  }
  if (cart.orderDiscount || cart.scPwd?.beneficiaries.length || cart.lines.some((l) => l.lineDiscount)) {
    await logActivity(tx, {
      ...auditFrom(ctx),
      shiftId,
      approverStaffId: approver,
      actionType: "DISCOUNT_APPLIED",
      entityType: "Order",
      entityId: orderId,
      metadata: {
        orderDiscount: cart.orderDiscount ?? null,
        lineDiscounts: cart.lines.filter((l) => l.lineDiscount).length,
        scPwdBeneficiaries: cart.scPwd?.beneficiaries.length ?? 0,
      },
    });
  }
}

// ---------------------------------------------------------------------------
// Create / edit / park
// ---------------------------------------------------------------------------

export async function createOrder(
  ctx: StaffContext,
  input: { idempotencyKey: string; cart: CartInput; park?: boolean; override?: OverrideInput | null; clientCreatedAt?: string | null },
) {
  const approver = await authorizeAll(ctx, input.park ? [...permissionsForCart(input.cart), "order.park"] : permissionsForCart(input.cart), input.override);
  const { override: _o, ...request } = input;

  const { result } = await withIdempotency({ tenantId: ctx.tenantId, key: input.idempotencyKey, scope: "order.create", request }, async (tx) => {
    await requireModule(tx, ctx.tenantId, "POS_CORE");
    const { shiftId } = await requireRegister(tx, ctx);
    const built = await buildCart(tx, { tenantId: ctx.tenantId, branchId: ctx.branchId, cart: input.cart, approverStaffId: approver });
    const terminal = await tx.terminal.findUniqueOrThrow({ where: { id: ctx.terminalId }, select: { code: true } });

    const order = await tx.order.create({
      data: {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        terminalId: ctx.terminalId,
        shiftId,
        createdById: ctx.staffId,
        idempotencyKey: input.idempotencyKey,
        orderNumber: `${terminal.code}-${Date.now().toString(36).toUpperCase()}`,
        orderType: input.cart.orderType,
        status: input.park ? "PARKED" : "OPEN",
        note: input.cart.note ?? null,
        clientCreatedAt: input.clientCreatedAt ? new Date(input.clientCreatedAt) : null,
        ...orderTotalsData(built),
      },
      select: { id: true },
    });
    await persistCart(tx, ctx, order.id, built);
    await logActivity(tx, { ...auditFrom(ctx), shiftId, approverStaffId: approver, actionType: input.park ? "ORDER_PARKED" : "ORDER_CREATED", entityType: "Order", entityId: order.id, metadata: { total: built.totals.totalAmount, lines: built.lines.length } });
    await logCartExtras(tx, ctx, order.id, shiftId, input.cart, approver);
    return orderDto(tx, order.id);
  });
  return result as Awaited<ReturnType<typeof orderDto>>;
}

/** Replace the cart of an OPEN/PARKED order with no payments yet (resume a parked ticket, add items). */
export async function updateOrderCart(ctx: StaffContext, input: { orderId: string; expectedVersion: number; cart: CartInput; override?: OverrideInput | null }) {
  const approver = await authorizeAll(ctx, permissionsForCart(input.cart), input.override);
  return prisma.$transaction(async (tx) => {
    const order = await lockOrder(tx, ctx, input.orderId);
    if (!EDITABLE.includes(order.status)) throw new AppError("INVALID_STATE", `Order is ${order.status}`);
    if (order.version !== input.expectedVersion) throw new AppError("CONFLICT", "Order changed on another device; reload it");
    const livePayments = await tx.orderPayment.count({ where: { orderId: order.id, status: { in: ["PENDING", "CAPTURED"] } } });
    if (livePayments) throw new AppError("INVALID_STATE", "Order already has payments");
    const { shiftId } = await requireRegister(tx, ctx);

    const built = await buildCart(tx, { tenantId: ctx.tenantId, branchId: ctx.branchId, cart: input.cart, approverStaffId: approver, reuseOrderId: order.id });
    await tx.serialNumber.updateMany({ where: { orderLine: { orderId: order.id } }, data: { orderLineId: null } });
    await tx.orderDiscount.deleteMany({ where: { orderId: order.id } });
    await tx.orderLineItem.deleteMany({ where: { orderId: order.id } });
    await tx.order.update({
      where: { id: order.id },
      data: { ...orderTotalsData(built), orderType: input.cart.orderType, note: input.cart.note ?? null, shiftId: order.shiftId ?? shiftId, version: { increment: 1 } },
    });
    await persistCart(tx, ctx, order.id, built);
    await logActivity(tx, { ...auditFrom(ctx), shiftId, approverStaffId: approver, actionType: "ORDER_CREATED", entityType: "Order", entityId: order.id, metadata: { event: "cart_updated", total: built.totals.totalAmount } });
    await logCartExtras(tx, ctx, order.id, shiftId, input.cart, approver);
    return orderDto(tx, order.id);
  }, TX_OPTS);
}

export async function setParked(ctx: StaffContext, input: { orderId: string; parked: boolean }) {
  await authorize(ctx, "order.park");
  return prisma.$transaction(async (tx) => {
    const order = await lockOrder(tx, ctx, input.orderId);
    const from: OrderStatus = input.parked ? "OPEN" : "PARKED";
    if (order.status !== from) {
      if (order.status === (input.parked ? "PARKED" : "OPEN")) return orderDto(tx, order.id); // idempotent
      throw new AppError("INVALID_STATE", `Order is ${order.status}`);
    }
    await tx.order.update({ where: { id: order.id }, data: { status: input.parked ? "PARKED" : "OPEN", version: { increment: 1 } } });
    if (input.parked) await logActivity(tx, { ...auditFrom(ctx), shiftId: order.shiftId, actionType: "ORDER_PARKED", entityType: "Order", entityId: order.id });
    return orderDto(tx, order.id);
  }, TX_OPTS);
}

export async function listParkedOrders(ctx: StaffContext) {
  return prisma.order.findMany({
    where: { tenantId: ctx.tenantId, branchId: ctx.branchId, status: { in: ["PARKED", "OPEN", "PARTIALLY_PAID"] } },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true, orderNumber: true, status: true, totalAmount: true, amountPaid: true, tableId: true, createdAt: true, version: true },
  });
}

/** Register "Order history": finished orders at this branch (today, or a search across days). */
export async function listOrderHistory(ctx: StaffContext, q?: string | null) {
  const term = q?.trim();
  const since = new Date(Date.now() - 36 * 3600_000);
  const rows = await prisma.order.findMany({
    where: {
      tenantId: ctx.tenantId,
      branchId: ctx.branchId,
      status: { in: ["COMPLETED", "PARTIALLY_REFUNDED", "REFUNDED", "VOIDED"] },
      ...(term
        ? { OR: [{ orderNumber: { contains: term, mode: "insensitive" as const } }, ...(/^\d{1,15}$/.test(term) ? [{ receiptNumber: BigInt(term) }] : [])] }
        : { createdAt: { gte: since } }),
    },
    orderBy: { createdAt: "desc" },
    take: 60,
    select: { id: true, orderNumber: true, receiptNumber: true, status: true, totalAmount: true, amountRefunded: true, createdAt: true, completedAt: true, terminalId: true },
  });
  return serialize(rows); // BigInt receipt numbers / Decimals -> strings for JSON
}

// ---------------------------------------------------------------------------
// Completion (inside the payment transaction)
// ---------------------------------------------------------------------------

async function settleOrder(tx: Tx, orderId: string, actor: { staffId: string | null; ip?: string | null }, opts: { allowNegativeStock?: boolean } = {}) {
  const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
  const payments = await tx.orderPayment.findMany({ where: { orderId, status: { in: [...SETTLING] } }, select: { amountApplied: true } });
  const paid = payments.reduce((a, p) => a.plus(dec(p.amountApplied)), ZERO);
  const total = dec(order.totalAmount);

  if (!PAYABLE.includes(order.status)) {
    // Late capture on a finished/voided order: keep the money record, flag for review.
    await tx.order.update({ where: { id: orderId }, data: { amountPaid: money(paid) } });
    return { completed: false };
  }
  if (paid.lessThan(total)) {
    await tx.order.update({ where: { id: orderId }, data: { amountPaid: money(paid), status: paid.greaterThan(0) ? "PARTIALLY_PAID" : order.status, version: { increment: 1 } } });
    return { completed: false };
  }

  // ---- COMPLETE: receipt number + grand total + stock, atomically ----
  const [seq] = await tx.$queryRaw<{ lastReceiptNumber: bigint }[]>`
    UPDATE "Terminal"
    SET "lastReceiptNumber" = "lastReceiptNumber" + 1,
        "grandTotalAccumulated" = "grandTotalAccumulated" + ${total.toFixed(2)}::numeric,
        "updatedAt" = now()
    WHERE "id" = ${order.terminalId}::uuid
    RETURNING "lastReceiptNumber"`;

  const modules = await enabledModules(tx, order.tenantId);
  if (modules.has("INVENTORY")) {
    const settings = await tx.tenantSettings.findUniqueOrThrow({ where: { tenantId: order.tenantId }, select: { allowNegativeStock: true } });
    const lines = await tx.orderLineItem.findMany({
      where: { orderId },
      select: { id: true, productId: true, quantity: true, modifiers: { select: { modifier: { select: { stockProductId: true, stockQuantity: true } } } } },
    });
    const sold = lines.map((l) => ({
      lineId: l.id,
      productId: l.productId,
      quantity: dec(l.quantity),
      modifiers: l.modifiers.map((m) => ({ stockProductId: m.modifier?.stockProductId ?? null, stockQuantity: m.modifier?.stockQuantity ? dec(m.modifier.stockQuantity) : null })),
    }));
    const deltas = expandDeductions(sold, await loadStockInfo(tx, order.tenantId, sold), await loadConversions(tx, order.tenantId), {
      inventoryEnabled: true,
      recipesEnabled: modules.has("RECIPES_BOM"),
    });
    const movements: StockMovement[] = deltas.map((x) => ({ productId: x.productId, delta: x.quantity.neg(), movementType: x.movementType, orderId, orderLineId: x.orderLineId }));
    await applyStockMovements(tx, {
      tenantId: order.tenantId,
      branchId: order.branchId,
      createdById: actor.staffId,
      allowNegative: settings.allowNegativeStock || opts.allowNegativeStock === true,
      movements,
    });
  }

  await tx.serialNumber.updateMany({ where: { orderLine: { orderId } }, data: { status: "SOLD" } });
  await tx.order.update({
    where: { id: orderId },
    data: { status: "COMPLETED", amountPaid: money(paid), receiptNumber: seq!.lastReceiptNumber, completedAt: new Date(), version: { increment: 1 } },
  });
  await logActivity(tx, {
    tenantId: order.tenantId,
    branchId: order.branchId,
    terminalId: order.terminalId,
    shiftId: order.shiftId,
    actorStaffId: actor.staffId,
    ipAddress: actor.ip ?? null,
    actionType: "ORDER_COMPLETED",
    entityType: "Order",
    entityId: orderId,
    metadata: { receiptNumber: seq!.lastReceiptNumber.toString(), total: money(total), paid: money(paid) },
  });
  return { completed: true };
}

async function loadStockInfo(tx: Tx, tenantId: string, sold: { productId: string | null; modifiers: { stockProductId: string | null }[] }[]) {
  const ids = new Set<string>();
  for (const s of sold) {
    if (s.productId) ids.add(s.productId);
    for (const m of s.modifiers) if (m.stockProductId) ids.add(m.stockProductId);
  }
  const first = await tx.product.findMany({ where: { tenantId, id: { in: [...ids] } }, include: { recipe: true } });
  for (const p of first) for (const r of p.recipe) ids.add(r.ingredientId);
  const all = await tx.product.findMany({ where: { tenantId, id: { in: [...ids] } }, include: { recipe: true } });
  return new Map<string, ProductStockInfo>(
    all.map((p) => [p.id, { id: p.id, trackStock: p.trackStock, isRecipe: p.isRecipe, baseUnitId: p.baseUnitId, recipe: p.recipe.map((r) => ({ ingredientId: r.ingredientId, unitId: r.unitId, quantity: dec(r.quantity) })) }]),
  );
}

async function loadConversions(tx: Tx, tenantId: string) {
  const rows = await tx.uomConversion.findMany({ where: { fromUnit: { tenantId } } });
  return rows.map((r) => ({ fromUnitId: r.fromUnitId, toUnitId: r.toUnitId, factor: dec(r.factor) }));
}

// ---------------------------------------------------------------------------
// Payments: cash & manual (captured immediately)
// ---------------------------------------------------------------------------

/**
 * A sale replayed from the offline queue already happened physically, so stock may go
 * negative (flagged in the ledger). Only honoured when the Offline Mode module is on.
 */
async function offlineReplay(tx: Tx, tenantId: string, offline: boolean | undefined): Promise<boolean> {
  return offline === true && (await enabledModules(tx, tenantId)).has("OFFLINE_MODE");
}

async function payableOrder(tx: Tx, ctx: StaffContext, orderId: string) {
  const order = await lockOrder(tx, ctx, orderId);
  if (!PAYABLE.includes(order.status)) throw new AppError("INVALID_STATE", `Order is ${order.status}`);
  if (order.branchId !== ctx.branchId) throw new AppError("FORBIDDEN", "Order belongs to another branch");
  const reserved = await tx.orderPayment.findMany({
    where: { orderId, OR: [{ status: { in: [...SETTLING] } }, { status: "PENDING", OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }] },
    select: { amountApplied: true },
  });
  const committed = reserved.reduce((a, p) => a.plus(dec(p.amountApplied)), ZERO);
  return { order, due: Dec.max(ZERO, dec(order.totalAmount).minus(committed)) };
}

export async function addCashPayment(ctx: StaffContext, input: { orderId: string; idempotencyKey: string; tendered: string; offline?: boolean }) {
  await authorize(ctx, "payment.cash");
  const { result } = await withIdempotency({ tenantId: ctx.tenantId, key: input.idempotencyKey, scope: "payment.cash", request: input }, async (tx) => {
    await requireModule(tx, ctx.tenantId, "CASH_PAYMENTS");
    const { shiftId } = await requireRegister(tx, ctx);
    const { order, due } = await payableOrder(tx, ctx, input.orderId);
    if (due.isZero()) throw new AppError("INVALID_STATE", "Nothing left to pay");
    const tendered = new Dec(input.tendered);
    if (!tendered.greaterThan(0) || tendered.decimalPlaces() > 2) throw new AppError("BAD_REQUEST", "Invalid amount tendered");
    const { amountApplied, change } = applyCashTender(tendered, due);

    const payment = await tx.orderPayment.create({
      data: {
        tenantId: ctx.tenantId,
        orderId: order.id,
        shiftId,
        receivedById: ctx.staffId,
        idempotencyKey: input.idempotencyKey,
        method: "CASH",
        status: "CAPTURED",
        amountApplied: money(amountApplied),
        amountTendered: money(round2(tendered)),
        changeGiven: money(change),
        capturedAt: new Date(),
      },
    });
    await logActivity(tx, { ...auditFrom(ctx), shiftId, actionType: "PAYMENT_CAPTURED", entityType: "OrderPayment", entityId: payment.id, metadata: { method: "CASH", orderId: order.id, applied: money(amountApplied), change: money(change), offline: input.offline === true } });
    await settleOrder(tx, order.id, ctx, { allowNegativeStock: await offlineReplay(tx, ctx.tenantId, input.offline) });
    return { paymentId: payment.id, change: money(change), order: await orderDto(tx, order.id) };
  });
  return result as { paymentId: string; change: string; order: Awaited<ReturnType<typeof orderDto>> };
}

export async function addManualPayment(
  ctx: StaffContext,
  input: { orderId: string; idempotencyKey: string; amount: string; channel: string; referenceNumber: string; offline?: boolean },
) {
  await authorize(ctx, "payment.manual");
  if (!input.referenceNumber.trim()) throw new AppError("BAD_REQUEST", "Reference number is required");
  const { result } = await withIdempotency({ tenantId: ctx.tenantId, key: input.idempotencyKey, scope: "payment.manual", request: input }, async (tx) => {
    await requireModule(tx, ctx.tenantId, "MANUAL_DIGITAL_PAYMENTS");
    const { shiftId } = await requireRegister(tx, ctx);
    const { order, due } = await payableOrder(tx, ctx, input.orderId);
    const amount = new Dec(input.amount);
    if (!amount.greaterThan(0) || amount.decimalPlaces() > 2) throw new AppError("BAD_REQUEST", "Invalid amount");
    if (amount.greaterThan(due)) throw new AppError("BAD_REQUEST", `Amount exceeds balance due (${money(due)})`);

    const payment = await tx.orderPayment.create({
      data: {
        tenantId: ctx.tenantId,
        orderId: order.id,
        shiftId,
        receivedById: ctx.staffId,
        idempotencyKey: input.idempotencyKey,
        method: "MANUAL_DIGITAL",
        status: "CAPTURED",
        amountApplied: money(amount),
        amountTendered: money(amount),
        manualChannel: input.channel.trim().toUpperCase(),
        referenceNumber: input.referenceNumber.trim(),
        capturedAt: new Date(),
      },
    });
    await logActivity(tx, { ...auditFrom(ctx), shiftId, actionType: "PAYMENT_CAPTURED", entityType: "OrderPayment", entityId: payment.id, metadata: { method: "MANUAL_DIGITAL", channel: input.channel, reference: input.referenceNumber, amount: money(amount) } });
    await settleOrder(tx, order.id, ctx, { allowNegativeStock: await offlineReplay(tx, ctx.tenantId, input.offline) });
    return { paymentId: payment.id, order: await orderDto(tx, order.id) };
  });
  return result as { paymentId: string; order: Awaited<ReturnType<typeof orderDto>> };
}

// ---------------------------------------------------------------------------
// Payments: online gateway (PENDING -> webhook/poll)
// ---------------------------------------------------------------------------

const QR_EXPIRY_SECONDS = 15 * 60;

export async function createGatewayPayment(
  ctx: StaffContext,
  input: { orderId: string; idempotencyKey: string; amount: string; method: GatewayMethod },
  deps: { gatewayFor: (tenantId: string) => Promise<{ adapter: import("../payments/gateway").GatewayAdapter; isLive: boolean }> },
) {
  await authorize(ctx, "payment.gateway");
  const amount = new Dec(input.amount);
  if (!amount.greaterThan(0) || amount.decimalPlaces() > 2) throw new AppError("BAD_REQUEST", "Invalid amount");

  // Phase 1 (tx): reserve the amount as a PENDING payment (idempotent on key).
  const { result } = await withIdempotency({ tenantId: ctx.tenantId, key: input.idempotencyKey, scope: "payment.gateway", request: input }, async (tx) => {
    await requireModule(tx, ctx.tenantId, "ONLINE_GATEWAY_PAYMENTS");
    const { shiftId } = await requireRegister(tx, ctx);
    const { order, due } = await payableOrder(tx, ctx, input.orderId);
    if (amount.greaterThan(due)) throw new AppError("BAD_REQUEST", `Amount exceeds balance due (${money(due)})`);
    const p = await tx.orderPayment.create({
      data: {
        tenantId: ctx.tenantId,
        orderId: order.id,
        shiftId,
        receivedById: ctx.staffId,
        idempotencyKey: input.idempotencyKey,
        method: "GATEWAY",
        status: "PENDING",
        provider: "PAYMONGO",
        providerMethod: input.method,
        amountApplied: money(amount),
        amountTendered: money(amount),
        expiresAt: new Date(Date.now() + QR_EXPIRY_SECONDS * 1000),
      },
      select: { id: true, orderId: true },
    });
    return { paymentId: p.id, orderId: p.orderId, orderNumber: order.orderNumber };
  });
  const reserved = result as { paymentId: string; orderId: string; orderNumber: string };

  // Phase 2 (network, outside tx). Provider Idempotency-Key = our payment id, so retries
  // after a crash here reuse the same intent instead of creating a second charge.
  const existing = await prisma.orderPayment.findUniqueOrThrow({ where: { id: reserved.paymentId } });
  if (existing.providerIntentId || existing.status !== "PENDING") return paymentDto(existing.id);

  const { adapter } = await deps.gatewayFor(ctx.tenantId);
  try {
    const intent = await adapter.createIntent({
      amount,
      method: input.method,
      description: `Order ${reserved.orderNumber}`,
      paymentId: reserved.paymentId,
      orderId: reserved.orderId,
      expirySeconds: QR_EXPIRY_SECONDS,
    });
    await prisma.orderPayment.updateMany({
      where: { id: reserved.paymentId, status: "PENDING" },
      data: { providerIntentId: intent.intentId, qrPayload: intent.qrImage ?? null, checkoutUrl: intent.checkoutUrl ?? null, expiresAt: intent.expiresAt },
    });
  } catch (e) {
    log.warn("gateway.createIntent.failed", { tenantId: ctx.tenantId, paymentId: reserved.paymentId, err: e as Error });
    await prisma.$transaction(async (tx) => {
      await tx.orderPayment.updateMany({ where: { id: reserved.paymentId, status: "PENDING", providerIntentId: null }, data: { status: "FAILED", failureReason: (e as Error).message.slice(0, 500) } });
      await logActivity(tx, { ...auditFrom(ctx), actionType: "PAYMENT_FAILED", entityType: "OrderPayment", entityId: reserved.paymentId, metadata: { stage: "create_intent", message: (e as Error).message.slice(0, 200) } });
    });
    throw new AppError("GATEWAY_ERROR", "Could not start online payment. Try again or use another method.");
  }
  return paymentDto(reserved.paymentId);
}

export async function paymentDto(paymentId: string) {
  const p = await prisma.orderPayment.findUniqueOrThrow({ where: { id: paymentId } });
  return toJsonSafe({
    id: p.id,
    orderId: p.orderId,
    method: p.method,
    status: p.status,
    amountApplied: p.amountApplied,
    providerMethod: p.providerMethod,
    qrImage: p.qrPayload,
    checkoutUrl: p.checkoutUrl,
    expiresAt: p.expiresAt,
    failureReason: p.failureReason,
  }) as { id: string; status: string; orderId: string; qrImage: string | null };
}

/**
 * THE single state transition for gateway payments — used by the webhook AND by polling.
 * Idempotent: repeated/late signals are no-ops, except a capture arriving after the POS
 * gave up (EXPIRED/CANCELLED/FAILED), which is recorded and flagged — money is never ignored.
 */
export async function applyGatewayStatus(
  tx: Tx,
  args: { tenantId: string; paymentId: string; status: "CAPTURED" | "FAILED" | "EXPIRED" | "CANCELLED"; providerPaymentId?: string | null; amountCentavos?: number | null; failureReason?: string | null; source: "webhook" | "poll" | "manual" },
): Promise<{ changed: boolean }> {
  // Lock ORDER first, then PAYMENT — the same order every other path uses (no deadlocks).
  const ref = await tx.orderPayment.findFirst({ where: { id: args.paymentId, tenantId: args.tenantId }, select: { orderId: true } });
  if (!ref) throw new AppError("NOT_FOUND", "Payment not found");
  await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${ref.orderId}::uuid FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "OrderPayment" WHERE "id" = ${args.paymentId}::uuid FOR UPDATE`;
  const p = await tx.orderPayment.findUniqueOrThrow({ where: { id: args.paymentId } });

  if (p.status === args.status) return { changed: false };
  if (p.status === "CAPTURED" || p.status === "PARTIALLY_REFUNDED" || p.status === "REFUNDED") return { changed: false };

  if (args.status === "CAPTURED") {
    if (args.amountCentavos != null && !new Dec(args.amountCentavos).div(100).equals(dec(p.amountApplied))) {
      log.error("gateway.amount_mismatch", { paymentId: p.id, expected: money(dec(p.amountApplied)), got: args.amountCentavos });
      throw new AppError("CONFLICT", "Captured amount does not match payment");
    }
    const late = p.status !== "PENDING";
    await tx.orderPayment.update({ where: { id: p.id }, data: { status: "CAPTURED", providerPaymentId: args.providerPaymentId ?? p.providerPaymentId, capturedAt: new Date(), failureReason: null } });
    const order = await tx.order.findUniqueOrThrow({ where: { id: p.orderId }, select: { status: true, branchId: true, terminalId: true, shiftId: true } });
    await logActivity(tx, {
      tenantId: args.tenantId,
      branchId: order.branchId,
      terminalId: order.terminalId,
      shiftId: p.shiftId,
      actorStaffId: null,
      actionType: "PAYMENT_CAPTURED",
      entityType: "OrderPayment",
      entityId: p.id,
      metadata: { method: "GATEWAY", source: args.source, late, needsReview: late || !PAYABLE.includes(order.status), amount: money(dec(p.amountApplied)) },
    });
    await settleOrder(tx, p.orderId, { staffId: null });
    return { changed: true };
  }

  if (p.status !== "PENDING") return { changed: false }; // FAILED/EXPIRED/CANCELLED are terminal among themselves
  await tx.orderPayment.update({ where: { id: p.id }, data: { status: args.status, failureReason: args.failureReason ?? null } });
  const order = await tx.order.findUniqueOrThrow({ where: { id: p.orderId }, select: { branchId: true, terminalId: true } });
  await logActivity(tx, { tenantId: args.tenantId, branchId: order.branchId, terminalId: order.terminalId, shiftId: p.shiftId, actionType: "PAYMENT_FAILED", entityType: "OrderPayment", entityId: p.id, metadata: { status: args.status, source: args.source, reason: args.failureReason ?? null } });
  return { changed: true };
}

/** POS polling fallback (webhook may be delayed). Asks the provider, then applies the same transition. */
export async function refreshGatewayPayment(
  ctx: StaffContext,
  paymentId: string,
  deps: { gatewayFor: (tenantId: string) => Promise<{ adapter: import("../payments/gateway").GatewayAdapter }> },
) {
  const p = await prisma.orderPayment.findFirst({ where: { id: paymentId, tenantId: ctx.tenantId, method: "GATEWAY" } });
  if (!p) throw new AppError("NOT_FOUND", "Payment not found");
  if (p.status === "PENDING" && p.providerIntentId) {
    const { adapter } = await deps.gatewayFor(ctx.tenantId);
    const s = await adapter.retrieveIntent(p.providerIntentId);
    const expired = s.status === "PENDING" && p.expiresAt && p.expiresAt < new Date();
    const target = expired ? "EXPIRED" : s.status;
    if (target !== "PENDING") {
      await prisma.$transaction(
        (tx) => applyGatewayStatus(tx, { tenantId: ctx.tenantId, paymentId: p.id, status: target, providerPaymentId: s.providerPaymentId ?? null, amountCentavos: s.amountCentavos ?? null, failureReason: s.failureReason ?? null, source: "poll" }),
        TX_OPTS,
      );
    }
  }
  return paymentDto(paymentId);
}

/** Cashier abandons a QR. A capture that still arrives later is recorded and flagged (see applyGatewayStatus). */
export async function cancelGatewayPayment(ctx: StaffContext, paymentId: string) {
  await prisma.$transaction(async (tx) => {
    const p = await tx.orderPayment.findFirst({ where: { id: paymentId, tenantId: ctx.tenantId, method: "GATEWAY" }, select: { id: true } });
    if (!p) throw new AppError("NOT_FOUND", "Payment not found");
    await applyGatewayStatus(tx, { tenantId: ctx.tenantId, paymentId, status: "CANCELLED", source: "manual" });
  }, TX_OPTS);
  return paymentDto(paymentId);
}

// ---------------------------------------------------------------------------
// Void
// ---------------------------------------------------------------------------

export async function voidOrder(ctx: StaffContext, input: { orderId: string; reason: string; override?: OverrideInput | null }) {
  if (!input.reason.trim()) throw new AppError("BAD_REQUEST", "Void reason is required");
  const approver = await authorize(ctx, "order.void", input.override);

  return prisma.$transaction(async (tx) => {
    const order = await lockOrder(tx, ctx, input.orderId);
    if (!["OPEN", "PARKED", "PARTIALLY_PAID", "COMPLETED"].includes(order.status)) throw new AppError("INVALID_STATE", `Cannot void a ${order.status} order`);
    const payments = await tx.orderPayment.findMany({ where: { orderId: order.id } });
    if (payments.some((p) => p.method === "GATEWAY" && p.status === "CAPTURED")) {
      throw new AppError("INVALID_STATE", "Order has an online payment — use Refund instead of Void");
    }
    const modules = await enabledModules(tx, ctx.tenantId);
    let currentShiftId: string | null = null;
    if (modules.has("SHIFT_MANAGEMENT")) {
      currentShiftId = (await tx.shift.findFirst({ where: { terminalId: ctx.terminalId, status: "OPEN" }, select: { id: true } }))?.id ?? null;
      if (order.status === "COMPLETED" && order.shiftId !== currentShiftId) {
        throw new AppError("INVALID_STATE", "Completed orders can only be voided during the same shift — use Refund");
      }
    }

    // Reverse captured cash/manual tenders. Cash goes back out of the drawer.
    const cashBack = payments.filter((p) => p.method === "CASH" && p.status === "CAPTURED").reduce((a, p) => a.plus(dec(p.amountApplied)), ZERO);
    if (cashBack.greaterThan(0) && modules.has("SHIFT_MANAGEMENT")) {
      if (!currentShiftId) throw new AppError("INVALID_STATE", "Open a shift to return cash");
      await tx.cashMovement.create({
        data: { tenantId: ctx.tenantId, shiftId: currentShiftId, type: "CASH_OUT", amount: money(cashBack), reasonCode: "VOID_REVERSAL", note: `Void ${order.orderNumber}`, createdById: ctx.staffId, approvedById: approver, idempotencyKey: randomUUID() },
      });
    }
    for (const p of payments) {
      if (p.status === "CAPTURED") await tx.orderPayment.update({ where: { id: p.id }, data: { status: "REFUNDED", amountRefunded: p.amountApplied } });
      else if (p.status === "PENDING") await tx.orderPayment.update({ where: { id: p.id }, data: { status: "CANCELLED" } });
    }

    let voidNumber: bigint | null = null;
    if (order.status === "COMPLETED") {
      // Reverse every stock movement of this sale.
      const entries = await tx.stockLedgerEntry.findMany({ where: { orderId: order.id, movementType: { in: ["SALE", "RECIPE_DEDUCTION"] } } });
      await applyStockMovements(tx, {
        tenantId: ctx.tenantId,
        branchId: order.branchId,
        createdById: ctx.staffId,
        approvedById: approver,
        allowNegative: true,
        movements: entries.map((e) => ({ productId: e.productId, delta: dec(e.quantityDelta).neg(), movementType: "RETURN", orderId: order.id, orderLineId: e.orderLineId, reasonCode: "VOID" })),
      });
      const [v] = await tx.$queryRaw<{ lastVoidNumber: bigint }[]>`
        UPDATE "Terminal" SET "lastVoidNumber" = "lastVoidNumber" + 1, "updatedAt" = now()
        WHERE "id" = ${order.terminalId}::uuid RETURNING "lastVoidNumber"`;
      voidNumber = v!.lastVoidNumber;
      await tx.serialNumber.updateMany({ where: { orderLine: { orderId: order.id } }, data: { status: "IN_STOCK", orderLineId: null } });
    } else {
      await tx.serialNumber.updateMany({ where: { orderLine: { orderId: order.id } }, data: { orderLineId: null } });
    }

    await tx.order.update({
      where: { id: order.id },
      data: { status: "VOIDED", voidReason: input.reason.trim(), voidedById: ctx.staffId, voidApprovedById: approver, voidedAt: new Date(), voidNumber, version: { increment: 1 } },
    });
    await logActivity(tx, { ...auditFrom(ctx), shiftId: currentShiftId ?? order.shiftId, approverStaffId: approver, actionType: "ORDER_VOIDED", entityType: "Order", entityId: order.id, metadata: { reason: input.reason, previousStatus: order.status, cashReturned: money(cashBack), voidNumber: voidNumber?.toString() ?? null } });
    return orderDto(tx, order.id);
  }, TX_OPTS);
}

// ---------------------------------------------------------------------------
// Refunds (partial / full, tender-aware)
// ---------------------------------------------------------------------------

export interface RefundLineInput {
  orderLineId: string;
  quantity: string;
}

export async function refundOrder(
  ctx: StaffContext,
  input: { orderId: string; idempotencyKey: string; lines: RefundLineInput[]; reason: string; restock: boolean; override?: OverrideInput | null },
  deps: { gatewayFor: (tenantId: string) => Promise<{ adapter: import("../payments/gateway").GatewayAdapter }> },
) {
  if (!input.reason.trim()) throw new AppError("BAD_REQUEST", "Refund reason is required");
  if (!input.lines.length) throw new AppError("BAD_REQUEST", "Select items to refund");
  const approver = await authorize(ctx, "refund.create", input.override);
  const { override: _o, ...request } = input;

  const { result } = await withIdempotency({ tenantId: ctx.tenantId, key: input.idempotencyKey, scope: "refund.create", request }, async (tx) => {
    const order = await lockOrder(tx, ctx, input.orderId);
    if (!["COMPLETED", "PARTIALLY_REFUNDED"].includes(order.status)) throw new AppError("INVALID_STATE", `Cannot refund a ${order.status} order`);
    const modules = await enabledModules(tx, ctx.tenantId);

    // ---- amounts per line (cumulative differencing => exact totals) ----
    const lineIds = input.lines.map((l) => l.orderLineId);
    if (new Set(lineIds).size !== lineIds.length) throw new AppError("BAD_REQUEST", "Duplicate line in refund");
    const lines = await tx.orderLineItem.findMany({ where: { orderId: order.id, id: { in: lineIds } } });
    if (lines.length !== lineIds.length) throw new AppError("NOT_FOUND", "Line not found on this order");

    let total = ZERO;
    let vatTotal = ZERO;
    const refundLines: { orderLineId: string; quantity: Dec; amount: Dec; vat: Dec; prev: Dec; lineQty: Dec }[] = [];
    for (const req of input.lines) {
      const line = lines.find((l) => l.id === req.orderLineId)!;
      const k = new Dec(req.quantity);
      if (!k.greaterThan(0) || k.decimalPlaces() > 3) throw new AppError("BAD_REQUEST", "Invalid refund quantity");
      const prev = dec(line.quantityRefunded);
      const lineQty = dec(line.quantity);
      if (prev.plus(k).greaterThan(lineQty)) throw new AppError("BAD_REQUEST", `Only ${lineQty.minus(prev).toString()} of "${line.productName}" left to refund`);
      const amount = proportionalRefund(dec(line.lineTotal), lineQty, prev, k);
      const vat = proportionalRefund(dec(line.vatAmount), lineQty, prev, k);
      total = total.plus(amount);
      vatTotal = vatTotal.plus(vat);
      refundLines.push({ orderLineId: line.id, quantity: k, amount, vat, prev, lineQty });
    }

    // ---- map refund amount onto original tenders, newest first (LIFO) ----
    const payments = await tx.orderPayment.findMany({ where: { orderId: order.id, status: { in: ["CAPTURED", "PARTIALLY_REFUNDED"] } }, orderBy: { capturedAt: "desc" } });
    let remaining = total;
    const tenders: { payment: (typeof payments)[number]; amount: Dec }[] = [];
    for (const p of payments) {
      if (remaining.isZero()) break;
      const available = dec(p.amountApplied).minus(dec(p.amountRefunded));
      const take = Dec.min(available, remaining);
      if (take.greaterThan(0)) {
        tenders.push({ payment: p, amount: take });
        remaining = remaining.minus(take);
      }
    }
    if (remaining.greaterThan(0)) throw new AppError("CONFLICT", "Refund exceeds refundable payments", { shortfall: money(remaining) });

    let shiftId: string | null = null;
    const needsDrawer = tenders.some((t) => t.payment.method === "CASH");
    if (modules.has("SHIFT_MANAGEMENT")) {
      shiftId = (await tx.shift.findFirst({ where: { terminalId: ctx.terminalId, status: "OPEN" }, select: { id: true } }))?.id ?? null;
      if (needsDrawer && !shiftId) throw new AppError("INVALID_STATE", "Open a shift to pay out a cash refund");
    }

    const [seq] = await tx.$queryRaw<{ lastRefundNumber: bigint }[]>`
      UPDATE "Terminal" SET "lastRefundNumber" = "lastRefundNumber" + 1, "updatedAt" = now()
      WHERE "id" = ${ctx.terminalId}::uuid RETURNING "lastRefundNumber"`;

    const hasGateway = tenders.some((t) => t.payment.method === "GATEWAY");
    const refund = await tx.refund.create({
      data: {
        tenantId: ctx.tenantId,
        orderId: order.id,
        terminalId: ctx.terminalId,
        shiftId,
        idempotencyKey: input.idempotencyKey,
        refundNumber: seq!.lastRefundNumber,
        status: hasGateway ? "PENDING" : "COMPLETED",
        reason: input.reason.trim(),
        restock: input.restock,
        amount: money(total),
        vatAmount: money(vatTotal),
        createdById: ctx.staffId,
        approvedById: approver,
        completedAt: hasGateway ? null : new Date(),
        lines: { create: refundLines.map((l) => ({ orderLineId: l.orderLineId, quantity: l.quantity.toFixed(3), amount: money(l.amount), vatAmount: money(l.vat) })) },
        tenders: {
          create: tenders.map((t) => ({
            paymentId: t.payment.id,
            method: t.payment.method,
            amount: money(t.amount),
            status: t.payment.method === "GATEWAY" ? "PENDING" : "COMPLETED",
            affectsDrawer: t.payment.method === "CASH",
            referenceNumber: t.payment.method === "MANUAL_DIGITAL" ? `REFUND-OF-${t.payment.referenceNumber ?? ""}` : null,
          })),
        },
      },
      include: { tenders: true },
    });

    for (const t of tenders) {
      const newRefunded = dec(t.payment.amountRefunded).plus(t.amount);
      await tx.orderPayment.update({
        where: { id: t.payment.id },
        data: { amountRefunded: money(newRefunded), status: newRefunded.equals(dec(t.payment.amountApplied)) ? "REFUNDED" : "PARTIALLY_REFUNDED" },
      });
    }

    for (const l of refundLines) {
      await tx.orderLineItem.update({ where: { id: l.orderLineId }, data: { quantityRefunded: l.prev.plus(l.quantity).toFixed(3) } });
    }

    // ---- restock: return the same proportion of what the line consumed ----
    if (input.restock && modules.has("INVENTORY")) {
      const entries = await tx.stockLedgerEntry.findMany({ where: { orderId: order.id, orderLineId: { in: lineIds }, movementType: { in: ["SALE", "RECIPE_DEDUCTION"] } } });
      const movements: StockMovement[] = [];
      for (const e of entries) {
        const l = refundLines.find((x) => x.orderLineId === e.orderLineId)!;
        const consumed = dec(e.quantityDelta).neg();
        const r3 = (q: Dec) => (q.equals(l.lineQty) ? consumed : consumed.times(q).div(l.lineQty).toDecimalPlaces(3, Dec.ROUND_HALF_UP));
        const back = r3(l.prev.plus(l.quantity)).minus(r3(l.prev));
        movements.push({ productId: e.productId, delta: back, movementType: "RETURN", orderId: order.id, orderLineId: e.orderLineId, refundId: refund.id, reasonCode: "REFUND" });
      }
      await applyStockMovements(tx, { tenantId: ctx.tenantId, branchId: order.branchId, createdById: ctx.staffId, approvedById: approver, allowNegative: true, movements });
    }
    if (modules.has("SERIAL_TRACKING")) {
      // Fully refunded serialized lines: serials come back (inspect before reselling).
      for (const l of refundLines) {
        if (l.prev.plus(l.quantity).equals(l.lineQty)) {
          await tx.serialNumber.updateMany({ where: { orderLineId: l.orderLineId }, data: { status: "RETURNED" } });
        }
      }
    }

    const allLines = await tx.orderLineItem.findMany({ where: { orderId: order.id }, select: { quantity: true, quantityRefunded: true } });
    const fully = allLines.every((l) => dec(l.quantityRefunded).equals(dec(l.quantity)));
    await tx.order.update({
      where: { id: order.id },
      data: { amountRefunded: money(dec(order.amountRefunded).plus(total)), status: fully ? "REFUNDED" : "PARTIALLY_REFUNDED", version: { increment: 1 } },
    });
    await logActivity(tx, {
      ...auditFrom(ctx),
      shiftId,
      approverStaffId: approver,
      actionType: fully ? "ORDER_REFUNDED_FULL" : "ORDER_REFUNDED_PARTIAL",
      entityType: "Refund",
      entityId: refund.id,
      metadata: { orderId: order.id, amount: money(total), tenders: tenders.map((t) => ({ method: t.payment.method, amount: money(t.amount) })), restock: input.restock },
    });
    return {
      refundId: refund.id,
      refundNumber: seq!.lastRefundNumber.toString(),
      amount: money(total),
      status: refund.status,
      tenders: refund.tenders.map((t) => ({ method: t.method, amount: dec(t.amount).toFixed(2), status: t.status })),
      pendingGatewayTenders: refund.tenders.filter((t) => t.status === "PENDING").map((t) => t.id),
    };
  });

  const out = result as { refundId: string; refundNumber: string; amount: string; status: string; tenders: { method: string; amount: string; status: string }[]; pendingGatewayTenders: string[] };
  // Gateway refunds happen after commit (network). Failures leave the tender PENDING/FAILED for retry.
  for (const tenderId of out.pendingGatewayTenders) await processGatewayRefundTender(ctx.tenantId, tenderId, deps).catch(() => undefined);
  return out;
}

/** Call the provider for one PENDING gateway refund tender. Safe to retry (provider idempotency key = tender id). */
export async function processGatewayRefundTender(
  tenantId: string,
  tenderId: string,
  deps: { gatewayFor: (tenantId: string) => Promise<{ adapter: import("../payments/gateway").GatewayAdapter }> },
): Promise<void> {
  const t = await prisma.refundTender.findFirst({ where: { id: tenderId, refund: { tenantId } }, include: { payment: true, refund: true } });
  // PENDING (first try) or FAILED (manual retry). Provider idempotency key = tender id.
  if (!t || (t.status !== "PENDING" && t.status !== "FAILED") || t.providerRefundId) return;
  if (!t.payment.providerPaymentId) {
    await prisma.refundTender.update({ where: { id: t.id }, data: { status: "FAILED" } });
    return;
  }
  const { adapter } = await deps.gatewayFor(tenantId);
  try {
    const res = await adapter.refund({ providerPaymentId: t.payment.providerPaymentId, amount: dec(t.amount), reason: t.refund.reason, idempotencyKey: t.id });
    await prisma.$transaction(async (tx) => {
      await tx.refundTender.update({ where: { id: t.id }, data: { providerRefundId: res.providerRefundId, status: res.status } });
      await finalizeRefundIfDone(tx, t.refundId);
    });
  } catch (e) {
    log.warn("gateway.refund.failed", { tenantId, tenderId, err: e as Error });
    await prisma.refundTender.update({ where: { id: t.id }, data: { status: "FAILED" } });
    throw e;
  }
}

/** Webhook: provider refund status update. */
export async function applyGatewayRefundStatus(tx: Tx, args: { tenantId: string; providerRefundId: string; status: "PENDING" | "COMPLETED" | "FAILED" }) {
  const t = await tx.refundTender.findFirst({ where: { providerRefundId: args.providerRefundId, refund: { tenantId: args.tenantId } } });
  if (!t || t.status === args.status || t.status === "COMPLETED") return;
  await tx.refundTender.update({ where: { id: t.id }, data: { status: args.status } });
  await finalizeRefundIfDone(tx, t.refundId);
}

/** Back-office list of gateway refunds needing attention (FAILED -> retry or settle manually). */
export async function failedGatewayRefunds(tenantId: string) {
  return prisma.refundTender.findMany({
    where: { status: "FAILED", method: "GATEWAY", refund: { tenantId } },
    include: { refund: { select: { id: true, orderId: true, refundNumber: true, reason: true } } },
    orderBy: { createdAt: "desc" },
  });
}

async function finalizeRefundIfDone(tx: Tx, refundId: string) {
  const tenders = await tx.refundTender.findMany({ where: { refundId }, select: { status: true } });
  if (tenders.every((t) => t.status === "COMPLETED")) {
    await tx.refund.updateMany({ where: { id: refundId, status: "PENDING" }, data: { status: "COMPLETED", completedAt: new Date() } });
  }
}
