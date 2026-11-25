import { Dec, ZERO, d, sum, type DecimalInput } from "../money/decimal";

/**
 * X / Z reading aggregation (pure). Formulas (docs/Money, Tax & Rounding.md#Readings):
 *   netSales      = Σ completed.total − Σ voided.total − Σ refunds.amount
 *   vatAmount     = Σ completed.vat − Σ voided.vat − Σ refunds.vat
 *   other buckets = Σ completed − Σ voided   (refunds reported separately)
 *   expectedCash  = openingFloat + cash payments − cash refunds + cash in − cash out
 * "completed" = orders that received a receipt number in the period (even if voided later
 * in the same period); "voided" = receipted orders voided in the period.
 */
export interface ReadingOrder {
  receiptNumber: bigint | null;
  grossAmount: DecimalInput;
  discountTotal: DecimalInput;
  scPwdDiscountTotal: DecimalInput;
  vatableSales: DecimalInput;
  vatAmount: DecimalInput;
  vatExemptSales: DecimalInput;
  zeroRatedSales: DecimalInput;
  totalAmount: DecimalInput;
}

export type Method = "CASH" | "GATEWAY" | "MANUAL_DIGITAL";

export interface ReadingInput {
  completed: readonly ReadingOrder[];
  voided: readonly ReadingOrder[];
  refunds: readonly { amount: DecimalInput; vatAmount: DecimalInput; tenders: readonly { method: Method; amount: DecimalInput; affectsDrawer: boolean }[] }[];
  payments: readonly { method: Method; amountApplied: DecimalInput }[];
  cashMovements: readonly { type: "CASH_IN" | "CASH_OUT" | "NO_SALE_OPEN"; amount: DecimalInput }[];
  openingFloat?: DecimalInput | null;
}

export interface ReadingResult {
  grossSales: Dec;
  discountTotal: Dec;
  scPwdDiscountTotal: Dec;
  voidTotal: Dec;
  refundTotal: Dec;
  netSales: Dec;
  vatableSales: Dec;
  vatAmount: Dec;
  vatExemptSales: Dec;
  zeroRatedSales: Dec;
  transactionCount: number;
  voidCount: number;
  refundCount: number;
  beginningReceipt: bigint | null;
  endingReceipt: bigint | null;
  paymentsByMethod: Record<Method, Dec>;
  refundsByMethod: Record<Method, Dec>;
  cashIn: Dec;
  cashOut: Dec;
  noSaleCount: number;
  expectedCash: Dec | null;
}

const field = (rows: readonly ReadingOrder[], k: keyof Omit<ReadingOrder, "receiptNumber">) => sum(rows.map((r) => d(r[k])));
const byMethod = (): Record<Method, Dec> => ({ CASH: ZERO, GATEWAY: ZERO, MANUAL_DIGITAL: ZERO });

export function computeReading(input: ReadingInput): ReadingResult {
  const c = input.completed;
  const v = input.voided;
  const refundTotal = sum(input.refunds.map((r) => d(r.amount)));
  const refundVat = sum(input.refunds.map((r) => d(r.vatAmount)));
  const voidTotal = field(v, "totalAmount");

  const paymentsByMethod = byMethod();
  for (const p of input.payments) paymentsByMethod[p.method] = paymentsByMethod[p.method].plus(d(p.amountApplied));
  const refundsByMethod = byMethod();
  let cashRefundsFromDrawer = ZERO;
  for (const r of input.refunds) {
    for (const t of r.tenders) {
      refundsByMethod[t.method] = refundsByMethod[t.method].plus(d(t.amount));
      if (t.affectsDrawer) cashRefundsFromDrawer = cashRefundsFromDrawer.plus(d(t.amount));
    }
  }
  const cashIn = sum(input.cashMovements.filter((m) => m.type === "CASH_IN").map((m) => d(m.amount)));
  const cashOut = sum(input.cashMovements.filter((m) => m.type === "CASH_OUT").map((m) => d(m.amount)));

  const receipts = c.map((o) => o.receiptNumber).filter((x): x is bigint => x !== null);
  const min = receipts.length ? receipts.reduce((a, b) => (b < a ? b : a)) : null;
  const max = receipts.length ? receipts.reduce((a, b) => (b > a ? b : a)) : null;

  return {
    grossSales: field(c, "grossAmount"),
    discountTotal: field(c, "discountTotal"),
    scPwdDiscountTotal: field(c, "scPwdDiscountTotal"),
    voidTotal,
    refundTotal,
    netSales: field(c, "totalAmount").minus(voidTotal).minus(refundTotal),
    vatableSales: field(c, "vatableSales").minus(field(v, "vatableSales")),
    vatAmount: field(c, "vatAmount").minus(field(v, "vatAmount")).minus(refundVat),
    vatExemptSales: field(c, "vatExemptSales").minus(field(v, "vatExemptSales")),
    zeroRatedSales: field(c, "zeroRatedSales").minus(field(v, "zeroRatedSales")),
    transactionCount: c.length,
    voidCount: v.length,
    refundCount: input.refunds.length,
    beginningReceipt: min,
    endingReceipt: max,
    paymentsByMethod,
    refundsByMethod,
    cashIn,
    cashOut,
    noSaleCount: input.cashMovements.filter((m) => m.type === "NO_SALE_OPEN").length,
    expectedCash:
      input.openingFloat === undefined || input.openingFloat === null
        ? null
        : d(input.openingFloat).plus(paymentsByMethod.CASH).minus(cashRefundsFromDrawer).plus(cashIn).minus(cashOut),
  };
}
