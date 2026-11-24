import DecimalBase from "decimal.js";

/**
 * Project-wide Decimal. High precision for intermediates; money is only rounded
 * at documented points via `round2` (half-up, away from zero — matches BIR practice).
 * Never use JS `number` for money, quantities, rates or UoM factors.
 */
export const Dec = DecimalBase.clone({
  precision: 40,
  rounding: DecimalBase.ROUND_HALF_UP,
  toExpNeg: -30,
  toExpPos: 30,
});
export type Dec = InstanceType<typeof Dec>;

/** Accepts decimal strings (preferred) or Decimal instances. Rejects floats on purpose. */
export type DecimalInput = string | Dec;

export const ZERO = new Dec(0);
export const ONE = new Dec(1);
export const CENT = new Dec("0.01");

export function d(value: DecimalInput): Dec {
  if (typeof value !== "string" && !(value instanceof Dec)) {
    throw new TypeError("Money/quantity values must be decimal strings or Dec, never number");
  }
  const out = new Dec(value);
  if (!out.isFinite()) throw new RangeError(`Invalid decimal: ${String(value)}`);
  return out;
}

/** Round to 2dp, half-up. The ONLY rounding used for stored money amounts. */
export function round2(value: Dec): Dec {
  return value.toDecimalPlaces(2, Dec.ROUND_HALF_UP);
}

export function sum(values: readonly Dec[]): Dec {
  return values.reduce((acc, v) => acc.plus(v), ZERO);
}

/** Fixed 2dp string for persistence / API transport. */
export function toMoneyString(value: Dec): string {
  return round2(value).toFixed(2);
}
