import { Dec, ZERO, d, round2, sum, type DecimalInput } from "../money/decimal";

export type PaymentStatus =
  | "PENDING"
  | "CAPTURED"
  | "FAILED"
  | "EXPIRED"
  | "CANCELLED"
  | "PARTIALLY_REFUNDED"
  | "REFUNDED";

/** Statuses whose amountApplied counts toward settling the order. */
const SETTLING: ReadonlySet<PaymentStatus> = new Set(["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"]);

export interface PaymentLike {
  status: PaymentStatus;
  amountApplied: DecimalInput;
}

export function amountPaid(payments: readonly PaymentLike[]): Dec {
  return sum(payments.filter((p) => SETTLING.has(p.status)).map((p) => d(p.amountApplied)));
}

/** Order may transition to COMPLETED iff SUM(captured amountApplied) >= totalAmount. */
export function isSettled(payments: readonly PaymentLike[], totalAmount: DecimalInput): boolean {
  return amountPaid(payments).greaterThanOrEqualTo(d(totalAmount));
}

export function remainingDue(payments: readonly PaymentLike[], totalAmount: DecimalInput): Dec {
  return Dec.max(ZERO, d(totalAmount).minus(amountPaid(payments)));
}

/**
 * Cash tender: amountApplied = min(tendered, due); change = tendered - applied.
 * Non-cash tenders must never exceed the remaining due (no change on digital).
 */
export function applyCashTender(tendered: DecimalInput, due: DecimalInput): { amountApplied: Dec; change: Dec } {
  const t = round2(d(tendered));
  const due2 = round2(d(due));
  if (t.isNegative() || due2.isNegative()) throw new RangeError("tendered and due must be >= 0");
  const amountApplied = Dec.min(t, due2);
  return { amountApplied, change: t.minus(amountApplied) };
}

/**
 * Refund amount for refunding `qty` more units of a line, given `alreadyRefundedQty`.
 * Uses cumulative differencing so that refunding the whole line in any number of
 * partial steps sums EXACTLY to the original rounded line amount.
 */
export function proportionalRefund(
  lineAmount: DecimalInput,
  lineQuantity: DecimalInput,
  alreadyRefundedQty: DecimalInput,
  qty: DecimalInput,
): Dec {
  const amount = d(lineAmount);
  const lineQty = d(lineQuantity);
  const prev = d(alreadyRefundedQty);
  const k = d(qty);
  if (!k.greaterThan(ZERO)) throw new RangeError("refund quantity must be > 0");
  if (prev.isNegative() || prev.plus(k).greaterThan(lineQty)) {
    throw new RangeError("refund quantity exceeds remaining refundable quantity");
  }
  const cumulative = (q: Dec) => (q.equals(lineQty) ? amount : round2(amount.times(q).div(lineQty)));
  return cumulative(prev.plus(k)).minus(cumulative(prev));
}
