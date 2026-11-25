import "server-only";
import type { Prisma } from "@prisma/client";
import { Dec } from "@/domain/money/decimal";
import { hasPermission } from "@/domain/rbac/permissions";
import { computeReading, type ReadingInput, type ReadingResult } from "@/domain/shift/reading";
import { auditFrom, logActivity } from "../audit";
import { dec, money, type OverrideInput, type StaffContext } from "../context";
import { prisma, TX_OPTS, type Tx } from "../db";
import { AppError } from "../errors";
import { toJsonSafe, withIdempotency } from "../idempotency";
import { authorize } from "./auth";
import { requireModule } from "./modules";

const ORDER_FIELDS = {
  receiptNumber: true,
  grossAmount: true,
  discountTotal: true,
  scPwdDiscountTotal: true,
  vatableSales: true,
  vatAmount: true,
  vatExemptSales: true,
  zeroRatedSales: true,
  totalAmount: true,
} as const;

const SETTLING = ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] as const;

function serializeReading(r: ReadingResult) {
  return toJsonSafe({
    ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Dec ? money(v) : v])),
    paymentsByMethod: Object.fromEntries(Object.entries(r.paymentsByMethod).map(([k, v]) => [k, money(v)])),
    refundsByMethod: Object.fromEntries(Object.entries(r.refundsByMethod).map(([k, v]) => [k, money(v)])),
  }) as Record<string, unknown>;
}

async function gather(
  tx: Tx,
  scope: { terminalId: string; from: Date; to: Date; shiftId?: string },
): Promise<Omit<ReadingInput, "openingFloat">> {
  const inPeriod = { gte: scope.from, lte: scope.to };
  const [completed, voided, refunds, payments, cashMovements] = await Promise.all([
    tx.order.findMany({ where: { terminalId: scope.terminalId, receiptNumber: { not: null }, completedAt: inPeriod }, select: ORDER_FIELDS }),
    tx.order.findMany({ where: { terminalId: scope.terminalId, receiptNumber: { not: null }, status: "VOIDED", voidedAt: inPeriod }, select: ORDER_FIELDS }),
    tx.refund.findMany({
      where: scope.shiftId ? { shiftId: scope.shiftId } : { terminalId: scope.terminalId, createdAt: inPeriod },
      select: { amount: true, vatAmount: true, tenders: { select: { method: true, amount: true, affectsDrawer: true } } },
    }),
    tx.orderPayment.findMany({
      where: scope.shiftId
        ? { shiftId: scope.shiftId, status: { in: [...SETTLING] } }
        : { order: { terminalId: scope.terminalId }, status: { in: [...SETTLING] }, capturedAt: inPeriod },
      select: { method: true, amountApplied: true },
    }),
    tx.cashMovement.findMany({
      where: scope.shiftId ? { shiftId: scope.shiftId } : { shift: { terminalId: scope.terminalId }, createdAt: inPeriod },
      select: { type: true, amount: true },
    }),
  ]);
  return {
    completed: completed.map((o) => ({ ...o, grossAmount: dec(o.grossAmount), discountTotal: dec(o.discountTotal), scPwdDiscountTotal: dec(o.scPwdDiscountTotal), vatableSales: dec(o.vatableSales), vatAmount: dec(o.vatAmount), vatExemptSales: dec(o.vatExemptSales), zeroRatedSales: dec(o.zeroRatedSales), totalAmount: dec(o.totalAmount) })),
    voided: voided.map((o) => ({ ...o, grossAmount: dec(o.grossAmount), discountTotal: dec(o.discountTotal), scPwdDiscountTotal: dec(o.scPwdDiscountTotal), vatableSales: dec(o.vatableSales), vatAmount: dec(o.vatAmount), vatExemptSales: dec(o.vatExemptSales), zeroRatedSales: dec(o.zeroRatedSales), totalAmount: dec(o.totalAmount) })),
    refunds: refunds.map((r) => ({ amount: dec(r.amount), vatAmount: dec(r.vatAmount), tenders: r.tenders.map((t) => ({ method: t.method, amount: dec(t.amount), affectsDrawer: t.affectsDrawer })) })),
    payments: payments.map((p) => ({ method: p.method, amountApplied: dec(p.amountApplied) })),
    cashMovements: cashMovements.map((m) => ({ type: m.type, amount: dec(m.amount) })),
  };
}

// ---------------------------------------------------------------------------

export async function openShift(ctx: StaffContext, input: { idempotencyKey: string; openingFloat: string }) {
  await authorize(ctx, "shift.open");
  const float = new Dec(input.openingFloat);
  if (float.isNegative() || float.decimalPlaces() > 2) throw new AppError("BAD_REQUEST", "Invalid opening float");
  const { result } = await withIdempotency({ tenantId: ctx.tenantId, key: input.idempotencyKey, scope: "shift.open", request: input }, async (tx) => {
    await requireModule(tx, ctx.tenantId, "SHIFT_MANAGEMENT");
    const open = await tx.shift.findFirst({ where: { terminalId: ctx.terminalId, status: "OPEN" }, select: { id: true } });
    if (open) throw new AppError("INVALID_STATE", "A shift is already open on this terminal", { shiftId: open.id });
    const shift = await tx.shift.create({
      data: { tenantId: ctx.tenantId, branchId: ctx.branchId, terminalId: ctx.terminalId, openedById: ctx.staffId, idempotencyKey: input.idempotencyKey, openingFloat: money(float) },
    });
    await logActivity(tx, { ...auditFrom(ctx), shiftId: shift.id, actionType: "SHIFT_OPENED", entityType: "Shift", entityId: shift.id, metadata: { openingFloat: money(float) } });
    return { shiftId: shift.id, openedAt: shift.openedAt.toISOString(), openingFloat: money(float) };
  });
  return result as { shiftId: string; openedAt: string; openingFloat: string };
}

export async function currentShift(ctx: StaffContext) {
  return prisma.shift.findFirst({ where: { terminalId: ctx.terminalId, status: "OPEN" }, select: { id: true, openedAt: true, openingFloat: true, openedById: true } });
}

const CASH_REASONS = ["CHANGE_FUND", "PETTY_CASH", "PICKUP", "PAYOUT", "CORRECTION", "OTHER"] as const;

export async function recordCashMovement(
  ctx: StaffContext,
  input: { idempotencyKey: string; type: "CASH_IN" | "CASH_OUT" | "NO_SALE_OPEN"; amount: string; reasonCode: string; note?: string | null; override?: OverrideInput | null },
) {
  const isNoSale = input.type === "NO_SALE_OPEN";
  const approver = await authorize(ctx, isNoSale ? "drawer.no_sale" : "shift.cash_movement", input.override);
  const amount = new Dec(isNoSale ? "0" : input.amount);
  if (!isNoSale && (!amount.greaterThan(0) || amount.decimalPlaces() > 2)) throw new AppError("BAD_REQUEST", "Invalid amount");
  if (!isNoSale && !(CASH_REASONS as readonly string[]).includes(input.reasonCode)) throw new AppError("BAD_REQUEST", "Invalid reason code");
  const { override: _o, ...request } = input;

  const { result } = await withIdempotency({ tenantId: ctx.tenantId, key: input.idempotencyKey, scope: "shift.cash", request }, async (tx) => {
    await requireModule(tx, ctx.tenantId, "SHIFT_MANAGEMENT");
    const shift = await tx.shift.findFirst({ where: { terminalId: ctx.terminalId, status: "OPEN" }, select: { id: true } });
    if (!shift) throw new AppError("INVALID_STATE", "Open a shift first");
    const m = await tx.cashMovement.create({
      data: { tenantId: ctx.tenantId, shiftId: shift.id, type: input.type, amount: money(amount), reasonCode: isNoSale ? "NO_SALE" : input.reasonCode, note: input.note ?? null, createdById: ctx.staffId, approvedById: approver, idempotencyKey: input.idempotencyKey },
    });
    await logActivity(tx, {
      ...auditFrom(ctx),
      shiftId: shift.id,
      approverStaffId: approver,
      actionType: isNoSale ? "NO_SALE_DRAWER_OPEN" : input.type === "CASH_IN" ? "CASH_IN" : "CASH_OUT",
      entityType: "CashMovement",
      entityId: m.id,
      metadata: { amount: money(amount), reasonCode: input.reasonCode, note: input.note ?? null },
    });
    return { cashMovementId: m.id, openDrawer: true };
  });
  return result as { cashMovementId: string; openDrawer: boolean };
}

/**
 * BLIND close: the cashier submits the physical count FIRST; expected cash and variance
 * are computed server-side and only revealed to staff holding shift.view_expected_cash.
 */
export async function closeShift(ctx: StaffContext, input: { shiftId: string; countedCash: string; countedBreakdown?: Prisma.InputJsonValue | null; override?: OverrideInput | null }) {
  const approver = await authorize(ctx, "shift.close", input.override);
  const counted = new Dec(input.countedCash);
  if (counted.isNegative() || counted.decimalPlaces() > 2) throw new AppError("BAD_REQUEST", "Invalid counted cash");

  const out = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Shift" WHERE "id" = ${input.shiftId}::uuid AND "tenantId" = ${ctx.tenantId}::uuid AND "terminalId" = ${ctx.terminalId}::uuid FOR UPDATE`;
    if (!rows.length) throw new AppError("NOT_FOUND", "Shift not found on this terminal");
    const shift = await tx.shift.findUniqueOrThrow({ where: { id: input.shiftId } });
    if (shift.status === "CLOSED") throw new AppError("INVALID_STATE", "Shift already closed");

    const now = new Date();
    const reading = computeReading({ ...(await gather(tx, { terminalId: ctx.terminalId, from: shift.openedAt, to: now, shiftId: shift.id })), openingFloat: dec(shift.openingFloat) });
    const expected = reading.expectedCash!;
    const variance = counted.minus(expected);

    await tx.shift.update({
      where: { id: shift.id },
      data: { status: "CLOSED", closedAt: now, closedById: ctx.staffId, countedCash: money(counted), ...(input.countedBreakdown ? { countedBreakdown: input.countedBreakdown } : {}), expectedCash: money(expected), variance: money(variance) },
    });
    await logActivity(tx, { ...auditFrom(ctx), shiftId: shift.id, approverStaffId: approver, actionType: "SHIFT_CLOSED", entityType: "Shift", entityId: shift.id, metadata: { counted: money(counted), expected: money(expected), variance: money(variance) } });
    return { counted, expected, variance, reading };
  }, TX_OPTS);

  const reveal = hasPermission(ctx.permissions, "shift.view_expected_cash") || approver !== null;
  return reveal
    ? { closed: true, countedCash: money(out.counted), expectedCash: money(out.expected), variance: money(out.variance), reading: serializeReading(out.reading) }
    : { closed: true, countedCash: money(out.counted) };
}

/** X reading: mid-shift snapshot (repeatable). */
export async function generateXReading(ctx: StaffContext) {
  await authorize(ctx, "shift.x_reading");
  return prisma.$transaction(async (tx) => {
    const shift = await tx.shift.findFirst({ where: { terminalId: ctx.terminalId, status: "OPEN" } });
    if (!shift) throw new AppError("INVALID_STATE", "No open shift");
    const now = new Date();
    const reading = computeReading({ ...(await gather(tx, { terminalId: ctx.terminalId, from: shift.openedAt, to: now, shiftId: shift.id })), openingFloat: dec(shift.openingFloat) });
    const terminal = await tx.terminal.findUniqueOrThrow({ where: { id: ctx.terminalId }, select: { grandTotalAccumulated: true } });
    const row = await persistReading(tx, ctx, { type: "X", shiftId: shift.id, from: shift.openedAt, to: now, reading, endingGT: dec(terminal.grandTotalAccumulated), beginningGT: dec(terminal.grandTotalAccumulated).minus(netReceipted(reading)), zCounter: null });
    await logActivity(tx, { ...auditFrom(ctx), shiftId: shift.id, actionType: "X_READING", entityType: "ShiftReading", entityId: row.id });
    return { readingId: row.id, ...serializeReading(reading) };
  }, TX_OPTS);
}

/** Z reading: end of day for the terminal; once per period; all shifts must be closed. */
export async function generateZReading(ctx: StaffContext) {
  await authorize(ctx, "shift.z_reading");
  return prisma.$transaction(async (tx) => {
    // Lock the terminal row: serializes Z readings and freezes the grand total.
    const [t] = await tx.$queryRaw<{ grandTotalAccumulated: string; lastZCounter: number; createdAt: Date }[]>`
      SELECT "grandTotalAccumulated"::text AS "grandTotalAccumulated", "lastZCounter", "createdAt"
      FROM "Terminal" WHERE "id" = ${ctx.terminalId}::uuid FOR UPDATE`;
    const open = await tx.shift.findFirst({ where: { terminalId: ctx.terminalId, status: "OPEN" }, select: { id: true } });
    if (open) throw new AppError("INVALID_STATE", "Close the open shift before the Z reading");
    const lastZ = await tx.shiftReading.findFirst({ where: { terminalId: ctx.terminalId, type: "Z" }, orderBy: { zCounter: "desc" }, select: { periodEnd: true, endingGrandTotal: true } });
    const from = lastZ ? new Date(lastZ.periodEnd.getTime() + 1) : t!.createdAt;
    const now = new Date();
    const reading = computeReading(await gather(tx, { terminalId: ctx.terminalId, from, to: now }));
    const endingGT = new Dec(t!.grandTotalAccumulated);
    const beginningGT = lastZ ? dec(lastZ.endingGrandTotal) : endingGT.minus(netReceipted(reading));
    const zCounter = t!.lastZCounter + 1;
    await tx.terminal.update({ where: { id: ctx.terminalId }, data: { lastZCounter: zCounter } });
    const row = await persistReading(tx, ctx, { type: "Z", shiftId: null, from, to: now, reading, endingGT, beginningGT, zCounter });
    await logActivity(tx, { ...auditFrom(ctx), actionType: "Z_READING", entityType: "ShiftReading", entityId: row.id, metadata: { zCounter } });
    return { readingId: row.id, zCounter, beginningGrandTotal: money(beginningGT), endingGrandTotal: money(endingGT), ...serializeReading(reading) };
  }, TX_OPTS);
}

/** Grand total accumulates totalAmount of every receipted sale (voids/refunds do not reduce it). */
function netReceipted(r: ReadingResult): Dec {
  return r.netSales.plus(r.voidTotal).plus(r.refundTotal);
}

async function persistReading(
  tx: Tx,
  ctx: StaffContext,
  a: { type: "X" | "Z"; shiftId: string | null; from: Date; to: Date; reading: ReadingResult; beginningGT: Dec; endingGT: Dec; zCounter: number | null },
) {
  const r = a.reading;
  return tx.shiftReading.create({
    data: {
      tenantId: ctx.tenantId,
      terminalId: ctx.terminalId,
      shiftId: a.shiftId,
      type: a.type,
      zCounter: a.zCounter,
      generatedById: ctx.staffId,
      periodStart: a.from,
      periodEnd: a.to,
      beginningReceipt: r.beginningReceipt,
      endingReceipt: r.endingReceipt,
      grossSales: money(r.grossSales),
      netSales: money(r.netSales),
      vatableSales: money(r.vatableSales),
      vatAmount: money(r.vatAmount),
      vatExemptSales: money(r.vatExemptSales),
      zeroRatedSales: money(r.zeroRatedSales),
      discountTotal: money(r.discountTotal),
      scPwdDiscountTotal: money(r.scPwdDiscountTotal),
      voidTotal: money(r.voidTotal),
      refundTotal: money(r.refundTotal),
      beginningGrandTotal: money(a.beginningGT),
      endingGrandTotal: money(a.endingGT),
      data: serializeReading(r) as Prisma.InputJsonValue,
    },
    select: { id: true },
  });
}
