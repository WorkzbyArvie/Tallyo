import { CENT, Dec, ZERO, round2, sum } from "./decimal";

/**
 * Split `amount` (rounded to cents) across `weights` proportionally using the
 * largest-remainder method so that the parts sum EXACTLY to round2(amount).
 * Ties go to the lower index (deterministic). No part exceeds its own weight
 * when `capAtWeight` is true (used for discounts so a line never goes negative).
 */
export function allocateCents(amount: Dec, weights: readonly Dec[], capAtWeight = true): Dec[] {
  const total = round2(amount);
  if (total.isNegative()) throw new RangeError("allocateCents: amount must be >= 0");
  if (weights.some((w) => w.isNegative())) throw new RangeError("allocateCents: weights must be >= 0");

  const weightSum = sum(weights);
  if (weights.length === 0 || weightSum.isZero()) {
    if (total.isZero()) return weights.map(() => ZERO);
    throw new RangeError("allocateCents: cannot allocate a non-zero amount over zero weights");
  }
  if (capAtWeight && total.greaterThan(weightSum)) {
    throw new RangeError("allocateCents: amount exceeds total weight");
  }

  const totalCents = total.div(CENT);
  const exact = weights.map((w) => totalCents.times(w).div(weightSum));
  const floors = exact.map((x) => x.floor());
  let remaining = totalCents.minus(sum(floors)).toNumber(); // small integer (< weights.length)

  const order = exact
    .map((x, i) => ({ i, frac: x.minus(x.floor()) }))
    .sort((a, b) => b.frac.comparedTo(a.frac) || a.i - b.i);

  const cents = [...floors];
  // Round-robin over the remainder ordering; skip parts that would exceed their weight.
  while (remaining > 0) {
    let progressed = false;
    for (const { i } of order) {
      if (remaining === 0) break;
      const next = cents[i]!.plus(1);
      if (capAtWeight && next.times(CENT).greaterThan(weights[i]!)) continue;
      cents[i] = next;
      remaining -= 1;
      progressed = true;
    }
    if (!progressed) throw new RangeError("allocateCents: unable to allocate within weight caps");
  }
  return cents.map((c) => c.times(CENT));
}
