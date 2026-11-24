import { describe, expect, it } from "vitest";
import { allocateCents } from "@/domain/money/allocate";
import { Dec, d, round2 } from "@/domain/money/decimal";
import { computeOrder, PricingError, type LineInput } from "@/domain/pricing/computeOrder";
import { applyCashTender, isSettled, proportionalRefund, remainingDue } from "@/domain/pricing/settlement";

const s = (x: Dec) => x.toFixed(2);
const vatable = (unitPrice: string, quantity = "1", extra: Partial<LineInput> = {}): LineInput => ({
  unitPrice,
  quantity,
  taxType: "VATABLE",
  scPwdEligible: true,
  ...extra,
});
const SC = (qualifiedCount: number, guestCount: number) => ({ qualifiedCount, guestCount, rate: "0.20" });

describe("rounding primitives", () => {
  it("round2 is half-up, not banker's", () => {
    expect(s(round2(d("0.125")))).toBe("0.13");
    expect(s(round2(d("0.135")))).toBe("0.14");
    expect(s(round2(d("2.345")))).toBe("2.35");
  });

  it("rejects JS numbers for money", () => {
    // @ts-expect-error — numbers are disallowed at the type level too
    expect(() => d(0.1)).toThrow(TypeError);
  });
});

describe("computeOrder — VAT", () => {
  it("VAT-inclusive 112.00 => 100.00 vatable + 12.00 VAT", () => {
    const r = computeOrder({ priceMode: "VAT_INCLUSIVE", vatRate: "0.12", lines: [vatable("112.00")] });
    expect(s(r.vatableSales)).toBe("100.00");
    expect(s(r.vatAmount)).toBe("12.00");
    expect(s(r.totalAmount)).toBe("112.00");
  });

  it("VAT-exclusive 100.00 => total 112.00", () => {
    const r = computeOrder({ priceMode: "VAT_EXCLUSIVE", vatRate: "0.12", lines: [vatable("100.00")] });
    expect(s(r.vatableSales)).toBe("100.00");
    expect(s(r.vatAmount)).toBe("12.00");
    expect(s(r.totalAmount)).toBe("112.00");
  });

  it("per-line rounding keeps net + VAT == total (10.00 incl.)", () => {
    const r = computeOrder({ priceMode: "VAT_INCLUSIVE", vatRate: "0.12", lines: [vatable("10.00")] });
    expect(s(r.vatableSales)).toBe("8.93");
    expect(s(r.vatAmount)).toBe("1.07");
    expect(s(r.totalAmount)).toBe("10.00");
  });

  it("receipt total is the sum of rounded lines", () => {
    const r = computeOrder({
      priceMode: "VAT_INCLUSIVE",
      vatRate: "0.12",
      lines: [vatable("10.00"), vatable("10.00"), vatable("10.00")],
    });
    expect(s(r.vatableSales)).toBe("26.79"); // 3 x 8.93 (sum of rounded lines)
    expect(s(r.vatAmount)).toBe("3.21");
    expect(s(r.totalAmount)).toBe("30.00");
  });

  it("VAT-exempt and zero-rated items carry no VAT", () => {
    const r = computeOrder({
      priceMode: "VAT_INCLUSIVE",
      vatRate: "0.12",
      lines: [
        { unitPrice: "50.00", quantity: "1", taxType: "VAT_EXEMPT", scPwdEligible: false },
        { unitPrice: "30.00", quantity: "2", taxType: "ZERO_RATED", scPwdEligible: false },
      ],
    });
    expect(s(r.vatExemptSales)).toBe("50.00");
    expect(s(r.zeroRatedSales)).toBe("60.00");
    expect(s(r.vatAmount)).toBe("0.00");
    expect(s(r.totalAmount)).toBe("110.00");
  });

  it("modifiers add to unit price and fractional quantity works", () => {
    const r = computeOrder({
      priceMode: "VAT_INCLUSIVE",
      vatRate: "0.12",
      lines: [vatable("100.00", "1.5", { modifiersUnitTotal: "12.00" })],
    });
    expect(s(r.grossAmount)).toBe("168.00");
    expect(s(r.totalAmount)).toBe("168.00");
    expect(s(r.vatableSales)).toBe("150.00");
  });
});

describe("computeOrder — discounts", () => {
  it("10% line discount on 112.00 incl.", () => {
    const r = computeOrder({
      priceMode: "VAT_INCLUSIVE",
      vatRate: "0.12",
      lines: [vatable("112.00", "1", { lineDiscount: { kind: "PERCENT", value: "0.10" } })],
    });
    expect(s(r.discountTotal)).toBe("11.20");
    expect(s(r.vatableSales)).toBe("90.00");
    expect(s(r.vatAmount)).toBe("10.80");
    expect(s(r.totalAmount)).toBe("100.80");
  });

  it("amount line discount is capped at the line amount", () => {
    const r = computeOrder({
      priceMode: "VAT_INCLUSIVE",
      vatRate: "0.12",
      lines: [vatable("50.00", "1", { lineDiscount: { kind: "AMOUNT", value: "80.00" } })],
    });
    expect(s(r.totalAmount)).toBe("0.00");
    expect(s(r.discountTotal)).toBe("50.00");
  });

  it("order discount is allocated by largest remainder and sums exactly", () => {
    const r = computeOrder({
      priceMode: "VAT_INCLUSIVE",
      vatRate: "0.12",
      lines: [vatable("10.00"), vatable("10.00"), vatable("10.00")],
      orderDiscount: { kind: "AMOUNT", value: "10.00" },
    });
    expect(r.lines.map((l) => s(l.discountAmount))).toEqual(["3.34", "3.33", "3.33"]);
    expect(s(r.discountTotal)).toBe("10.00");
    expect(s(r.totalAmount)).toBe("20.00");
  });

  it("rejects percent > 100%", () => {
    expect(() =>
      computeOrder({
        priceMode: "VAT_INCLUSIVE",
        vatRate: "0.12",
        lines: [vatable("10.00")],
        orderDiscount: { kind: "PERCENT", value: "1.5" },
      }),
    ).toThrow(PricingError);
  });
});

describe("computeOrder — Senior Citizen / PWD", () => {
  it("solo SC on 112.00 incl.: VAT removed, 20% off => 80.00", () => {
    const r = computeOrder({ priceMode: "VAT_INCLUSIVE", vatRate: "0.12", lines: [vatable("112.00")], scPwd: SC(1, 1) });
    expect(s(r.vatExemptionTotal)).toBe("12.00");
    expect(s(r.scPwdDiscountTotal)).toBe("20.00");
    expect(s(r.vatExemptSales)).toBe("80.00");
    expect(s(r.vatAmount)).toBe("0.00");
    expect(s(r.totalAmount)).toBe("80.00");
  });

  it("solo SC, VAT-exclusive 100.00 => 80.00", () => {
    const r = computeOrder({ priceMode: "VAT_EXCLUSIVE", vatRate: "0.12", lines: [vatable("100.00")], scPwd: SC(1, 1) });
    expect(s(r.totalAmount)).toBe("80.00");
    expect(s(r.vatExemptionTotal)).toBe("12.00");
  });

  it("shared order, 1 of 2 guests SC: proportional", () => {
    const r = computeOrder({ priceMode: "VAT_INCLUSIVE", vatRate: "0.12", lines: [vatable("224.00")], scPwd: SC(1, 2) });
    expect(s(r.vatExemptSales)).toBe("80.00");
    expect(s(r.vatableSales)).toBe("100.00");
    expect(s(r.vatAmount)).toBe("12.00");
    expect(s(r.totalAmount)).toBe("192.00");
  });

  it("ineligible items are untouched by SC/PWD", () => {
    const r = computeOrder({
      priceMode: "VAT_INCLUSIVE",
      vatRate: "0.12",
      lines: [vatable("112.00", "1", { scPwdEligible: false })],
      scPwd: SC(1, 1),
    });
    expect(s(r.totalAmount)).toBe("112.00");
    expect(s(r.scPwdDiscountTotal)).toBe("0.00");
  });

  it("no double discount: promo applies only to the non-qualified share", () => {
    const r = computeOrder({
      priceMode: "VAT_INCLUSIVE",
      vatRate: "0.12",
      lines: [vatable("224.00", "1", { lineDiscount: { kind: "PERCENT", value: "0.50" } })],
      scPwd: SC(1, 2),
    });
    // SC share 112 -> 80.00 ; regular share 112 -> 50% -> 56.00
    expect(s(r.discountTotal)).toBe("56.00");
    expect(s(r.totalAmount)).toBe("136.00");
  });

  it("rejects qualifiedCount > guestCount", () => {
    expect(() =>
      computeOrder({ priceMode: "VAT_INCLUSIVE", vatRate: "0.12", lines: [vatable("1.00")], scPwd: SC(3, 2) }),
    ).toThrow(PricingError);
  });
});

describe("invariants (deterministic fuzz)", () => {
  it("every line: total == vatable + VAT + exempt + zero-rated, all 2dp, non-negative", () => {
    let seed = 42;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const taxTypes = ["VATABLE", "VAT_EXEMPT", "ZERO_RATED"] as const;
    for (let run = 0; run < 300; run++) {
      const lines: LineInput[] = Array.from({ length: 1 + Math.floor(rand() * 6) }, () => ({
        unitPrice: (rand() * 999).toFixed(4),
        quantity: (0.001 + rand() * 20).toFixed(3),
        taxType: taxTypes[Math.floor(rand() * 3)]!,
        scPwdEligible: rand() > 0.5,
        ...(rand() > 0.7 ? { lineDiscount: { kind: "PERCENT" as const, value: rand().toFixed(4) } } : {}),
      }));
      const guests = 1 + Math.floor(rand() * 5);
      const r = computeOrder({
        priceMode: rand() > 0.5 ? "VAT_INCLUSIVE" : "VAT_EXCLUSIVE",
        vatRate: "0.12",
        lines,
        ...(rand() > 0.5 ? { orderDiscount: { kind: "AMOUNT" as const, value: (rand() * 200).toFixed(2) } } : {}),
        ...(rand() > 0.5 ? { scPwd: SC(Math.floor(rand() * (guests + 1)), guests) } : {}),
      });
      for (const l of r.lines) {
        const parts = l.vatableSales.plus(l.vatAmount).plus(l.vatExemptSales).plus(l.zeroRatedSales);
        expect(parts.equals(l.lineTotal)).toBe(true);
        for (const v of Object.values(l)) {
          expect(v.decimalPlaces()).toBeLessThanOrEqual(2);
          expect(v.isNegative()).toBe(false);
        }
      }
      expect(r.totalAmount.equals(r.lines.reduce((a, l) => a.plus(l.lineTotal), new Dec(0)))).toBe(true);
    }
  });
});

describe("allocateCents", () => {
  it("sums exactly and respects caps", () => {
    const parts = allocateCents(d("0.05"), [d("0.01"), d("0.01"), d("100")]);
    expect(parts.map(s)).toEqual(["0.00", "0.00", "0.05"]);
  });
  it("throws when amount exceeds weights", () => {
    expect(() => allocateCents(d("5"), [d("1"), d("1")])).toThrow(RangeError);
  });
});

describe("settlement", () => {
  it("completes only when captured sum >= total", () => {
    const pays = [
      { status: "CAPTURED" as const, amountApplied: "50.00" },
      { status: "PENDING" as const, amountApplied: "62.00" },
    ];
    expect(isSettled(pays, "112.00")).toBe(false);
    expect(s(remainingDue(pays, "112.00"))).toBe("62.00");
    expect(isSettled([pays[0]!, { status: "CAPTURED", amountApplied: "62.00" }], "112.00")).toBe(true);
  });

  it("failed/expired payments never count", () => {
    expect(isSettled([{ status: "FAILED", amountApplied: "999.00" }], "1.00")).toBe(false);
  });

  it("cash change", () => {
    const r = applyCashTender("500.00", "192.00");
    expect(s(r.amountApplied)).toBe("192.00");
    expect(s(r.change)).toBe("308.00");
    const partial = applyCashTender("100.00", "192.00");
    expect(s(partial.amountApplied)).toBe("100.00");
    expect(s(partial.change)).toBe("0.00");
  });

  it("partial refunds sum exactly to the line total", () => {
    const a = proportionalRefund("10.00", "3", "0", "1");
    const b = proportionalRefund("10.00", "3", "1", "1");
    const c = proportionalRefund("10.00", "3", "2", "1");
    expect([a, b, c].map(s)).toEqual(["3.33", "3.34", "3.33"]);
    expect(s(a.plus(b).plus(c))).toBe("10.00");
  });

  it("refund cannot exceed remaining quantity", () => {
    expect(() => proportionalRefund("10.00", "3", "2", "2")).toThrow(RangeError);
  });
});
