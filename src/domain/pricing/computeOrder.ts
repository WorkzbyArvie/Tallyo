import { allocateCents } from "../money/allocate";
import { Dec, ONE, ZERO, d, round2, sum, type DecimalInput } from "../money/decimal";

/**
 * Philippine POS pricing engine (pure, deterministic, no I/O).
 *
 * Rules (docs/Architecture/Money, Tax & Rounding.md):
 *  1. All math in Decimal at full precision; stored amounts rounded HALF-UP to 2dp PER LINE.
 *  2. Receipt totals = SUM of rounded line amounts (never re-rounded at order level).
 *  3. Per line: vatAmount = round2(regularTotal) - round2(vatableSales) so that
 *     lineTotal == vatableSales + vatAmount + vatExemptSales + zeroRatedSales exactly.
 *  4. SC/PWD (RA 9994 / RA 10754), VAT-registered seller:
 *       base      = VATABLE ? price / (1 + vatRate) : price     (VAT removed => VAT-exempt sale)
 *       discount  = base * scPwdRate (20%)
 *       net       = base - discount
 *     On shared orders only the qualified share (scPwdCount / guestCount) of each
 *     ELIGIBLE line gets the statutory treatment ("proportional" method).
 *  5. No double discount: promo line/order discounts apply only to the NON-qualified share.
 *  6. Order-level promo discount is allocated across lines by largest-remainder cents.
 */

export type PriceMode = "VAT_INCLUSIVE" | "VAT_EXCLUSIVE";
export type TaxType = "VATABLE" | "VAT_EXEMPT" | "ZERO_RATED";
export type DiscountInput =
  | { kind: "PERCENT"; value: DecimalInput } // fraction: "0.10" = 10%
  | { kind: "AMOUNT"; value: DecimalInput };

export interface LineInput {
  unitPrice: DecimalInput;
  quantity: DecimalInput;
  modifiersUnitTotal?: DecimalInput;
  taxType: TaxType;
  scPwdEligible: boolean;
  lineDiscount?: DiscountInput;
}

export interface OrderInput {
  priceMode: PriceMode;
  vatRate: DecimalInput; // "0.12"
  lines: readonly LineInput[];
  orderDiscount?: DiscountInput;
  scPwd?: { qualifiedCount: number; guestCount: number; rate: DecimalInput };
}

export interface LineResult {
  grossAmount: Dec;
  discountAmount: Dec; // promo: line + allocated order discount
  lineDiscountAmount: Dec; // promo line discount only
  orderDiscountAmount: Dec; // allocated share of the order discount
  scPwdDiscount: Dec;
  vatExemption: Dec; // VAT removed due to SC/PWD
  vatableSales: Dec;
  vatAmount: Dec;
  vatExemptSales: Dec;
  zeroRatedSales: Dec;
  lineTotal: Dec;
}

export interface OrderResult {
  lines: LineResult[];
  grossAmount: Dec;
  discountTotal: Dec;
  scPwdDiscountTotal: Dec;
  vatExemptionTotal: Dec;
  vatableSales: Dec;
  vatAmount: Dec;
  vatExemptSales: Dec;
  zeroRatedSales: Dec;
  totalAmount: Dec;
}

export class PricingError extends Error {
  override name = "PricingError";
}

function assertFraction(value: Dec, label: string): void {
  if (value.isNegative() || value.greaterThan(ONE)) throw new PricingError(`${label} must be between 0 and 1`);
}

function discountOn(base: Dec, discount: DiscountInput | undefined, label: string): Dec {
  if (!discount) return ZERO;
  const value = d(discount.value);
  if (discount.kind === "PERCENT") {
    assertFraction(value, `${label} percent`);
    return base.times(value);
  }
  if (value.isNegative()) throw new PricingError(`${label} amount must be >= 0`);
  return Dec.min(value, base);
}

export function computeOrder(input: OrderInput): OrderResult {
  const vatRate = d(input.vatRate);
  if (vatRate.isNegative()) throw new PricingError("vatRate must be >= 0");
  const vatFactor = ONE.plus(vatRate);
  const inclusive = input.priceMode === "VAT_INCLUSIVE";

  // ---- SC/PWD share ----
  let scRatio = ZERO;
  let scRate = ZERO;
  if (input.scPwd) {
    const { qualifiedCount, guestCount } = input.scPwd;
    if (!Number.isInteger(qualifiedCount) || !Number.isInteger(guestCount)) {
      throw new PricingError("SC/PWD counts must be integers");
    }
    if (guestCount < 1 || qualifiedCount < 0 || qualifiedCount > guestCount) {
      throw new PricingError("SC/PWD qualifiedCount must be between 0 and guestCount (>= 1)");
    }
    scRatio = new Dec(qualifiedCount).div(guestCount);
    scRate = d(input.scPwd.rate);
    assertFraction(scRate, "SC/PWD rate");
  }

  // ---- Pass 1: gross, SC share, promo line discount (exact) ----
  const pass1 = input.lines.map((line, idx) => {
    const qty = d(line.quantity);
    const unit = d(line.unitPrice).plus(line.modifiersUnitTotal === undefined ? ZERO : d(line.modifiersUnitTotal));
    if (!qty.greaterThan(ZERO)) throw new PricingError(`line ${idx + 1}: quantity must be > 0`);
    if (unit.isNegative()) throw new PricingError(`line ${idx + 1}: unit price must be >= 0`);

    const gross = unit.times(qty);
    const scPortion = line.scPwdEligible ? gross.times(scRatio) : ZERO;
    const regPortion = gross.minus(scPortion);
    const lineDisc = discountOn(regPortion, line.lineDiscount, `line ${idx + 1} discount`);
    return { line, gross, scPortion, lineDisc, regAfterLine: regPortion.minus(lineDisc) };
  });

  // ---- Order-level promo discount, allocated in cents over remaining regular amounts ----
  const bases = pass1.map((p) => p.regAfterLine);
  const orderDiscExact = discountOn(sum(bases), input.orderDiscount, "order discount");
  const orderDisc = Dec.min(round2(orderDiscExact), sum(bases).toDecimalPlaces(2, Dec.ROUND_DOWN));
  const allocations = allocateCents(orderDisc, bases);

  // ---- Pass 2: tax split + per-line rounding ----
  const lines: LineResult[] = pass1.map((p, i) => {
    const regFinal = p.regAfterLine.minus(allocations[i]!);
    const { taxType } = p.line;

    // Regular (non-qualified) share
    let regNet = ZERO;
    let regTotal = ZERO;
    let exemptExact = ZERO;
    let zeroExact = ZERO;
    if (taxType === "VATABLE") {
      regNet = inclusive ? regFinal.div(vatFactor) : regFinal;
      regTotal = inclusive ? regFinal : regFinal.times(vatFactor);
    } else if (taxType === "VAT_EXEMPT") {
      exemptExact = exemptExact.plus(regFinal);
    } else {
      zeroExact = zeroExact.plus(regFinal);
    }

    // Qualified SC/PWD share
    let scDisc = ZERO;
    let vatExemption = ZERO;
    if (p.scPortion.greaterThan(ZERO)) {
      let base = p.scPortion;
      if (taxType === "VATABLE") {
        base = inclusive ? p.scPortion.div(vatFactor) : p.scPortion;
        vatExemption = inclusive ? p.scPortion.minus(base) : base.times(vatRate);
      }
      scDisc = base.times(scRate);
      const net = base.minus(scDisc);
      if (taxType === "ZERO_RATED") zeroExact = zeroExact.plus(net);
      else exemptExact = exemptExact.plus(net);
    }

    const vatableSales = round2(regNet);
    const vatAmount = round2(regTotal).minus(vatableSales);
    const vatExemptSales = round2(exemptExact);
    const zeroRatedSales = round2(zeroExact);
    return {
      grossAmount: round2(p.gross),
      discountAmount: round2(p.lineDisc).plus(allocations[i]!),
      lineDiscountAmount: round2(p.lineDisc),
      orderDiscountAmount: allocations[i]!,
      scPwdDiscount: round2(scDisc),
      vatExemption: round2(vatExemption),
      vatableSales,
      vatAmount,
      vatExemptSales,
      zeroRatedSales,
      lineTotal: vatableSales.plus(vatAmount).plus(vatExemptSales).plus(zeroRatedSales),
    };
  });

  const total = (k: keyof LineResult) => sum(lines.map((l) => l[k]));
  return {
    lines,
    grossAmount: total("grossAmount"),
    discountTotal: total("discountAmount"),
    scPwdDiscountTotal: total("scPwdDiscount"),
    vatExemptionTotal: total("vatExemption"),
    vatableSales: total("vatableSales"),
    vatAmount: total("vatAmount"),
    vatExemptSales: total("vatExemptSales"),
    zeroRatedSales: total("zeroRatedSales"),
    totalAmount: total("lineTotal"),
  };
}
