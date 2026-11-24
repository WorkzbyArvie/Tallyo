---
title: Money, Tax & Rounding
tags:
  - architecture
  - money
  - bir
---

# Money, Tax & Rounding

Implementation: `src/domain/pricing/computeOrder.ts`, `src/domain/pricing/settlement.ts`, `src/domain/money/`.

## Number types

| Kind | Prisma | Example |
| --- | --- | --- |
| Stored money | `Decimal(14,2)` | `112.00` |
| Unit price / cost | `Decimal(14,4)` | `33.3333` |
| Quantity | `Decimal(14,3)` | `0.250` kg |
| Rate | `Decimal(7,4)` | `0.1200` |
| UoM factor | `Decimal(18,6)` | `1000.000000` |

JS `number` is **rejected** by `d()` at runtime and at the type level. Values cross the API as decimal **strings**.

## Rounding rule (decided)

> [!important] Half-up, per line, 2 dp
> Intermediates use full precision (40 significant digits). Each **line's** stored amounts are rounded **half-up** to 2 dp. The receipt total is the **sum of the rounded lines** and is never re-rounded.

Per line: `vatAmount = round2(regularTotal) - round2(vatableSales)`. This guarantees

$$lineTotal = vatableSales + vatAmount + vatExemptSales + zeroRatedSales$$

exactly. A DB CHECK enforces the same equation.

## VAT

- **Inclusive** (default): `net = price / 1.12`, `VAT = price - net`.
- **Exclusive:** `VAT = net × 0.12`, `total = net + VAT`.
- `VAT_EXEMPT` and `ZERO_RATED` items carry no VAT and are reported in separate buckets.

## Senior Citizen / PWD (RA 9994 / RA 10754)

For a VAT-registered seller and an eligible item:

$$base = \frac{price}{1.12} \quad discount = base \times 20\% \quad net = base - discount \;(\text{VAT-exempt sale})$$

Example: ₱112.00 inclusive → base ₱100.00, VAT exemption ₱12.00, discount ₱20.00, **pay ₱80.00**.

**Shared orders (proportional method):** with `scPwdCount` of `guestCount` diners qualifying, each eligible line splits into a qualified share (`count/guests`) that gets the statutory treatment and a regular share at full price.

**No double discount:** promo line and order discounts apply **only to the regular share**.

The beneficiary's name, ID number and TIN are recorded on `OrderDiscount` for the BIR SC/PWD sales book.

> [!question] Confirm with your accountant
> Some LGUs/BIR RDOs prefer per-item assignment over the proportional method for group meals. The engine isolates this in one place, so switching is a local change.

## Discounts

- Line: percent (fraction, `0.10`) or amount (capped at the line).
- Order: percent or amount, **allocated across lines in whole cents by largest remainder**. Ties go to the lower line number, and allocations sum exactly to the discount.

## Split payments & settlement

- The order completes only when `SUM(amountApplied WHERE status = CAPTURED) >= totalAmount`, checked inside the transaction.
- Cash: `amountApplied = min(tendered, due)`, `change = tendered - applied`. Non-cash payments never give change (a DB CHECK enforces this).

## Refunds

- Per line, by quantity. The amount uses **cumulative differencing**: `round2(T × (prev + k) / Q) - round2(T × prev / Q)`, so any sequence of partial refunds sums to exactly the original line total. Example: ₱10.00 / 3 → 3.33, 3.34, 3.33.
- Tender-aware: a refund maps to original payments through `RefundTender`. Only **cash** tenders affect the drawer (`affectsDrawer`). Gateway refunds go through the provider API, and manual refunds record a reference.
