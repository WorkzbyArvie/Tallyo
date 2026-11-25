import { describe, expect, it } from "vitest";
import { computeAttendance, distanceMeters, ipInCidrs } from "@/domain/attendance/compute";
import { Dec } from "@/domain/money/decimal";
import { computeReading } from "@/domain/shift/reading";
import { convert, expandDeductions, StockConfigError, totalsByProduct, type ProductStockInfo } from "@/domain/stock/deductions";

const t = (hhmm: string) => new Date(`2026-11-25T${hhmm}:00+08:00`);

describe("attendance", () => {
  const schedule = { startsAt: t("09:00"), endsAt: t("18:00"), breakMinutes: 60 };

  it("late, break and overtime", () => {
    const r = computeAttendance({
      clockInAt: t("09:20"),
      clockOutAt: t("19:00"),
      breaks: [{ start: "2026-11-25T12:00:00+08:00", end: "2026-11-25T13:00:00+08:00" }],
      schedule,
      lateGraceMinutes: 5,
    });
    expect(r).toEqual({ workedMinutes: 520, breakMinutes: 60, lateMinutes: 20, earlyOutMinutes: 0, undertimeMinutes: 0, overtimeMinutes: 60 });
  });

  it("early out and undertime; grace period suppresses small lateness", () => {
    const r = computeAttendance({ clockInAt: t("09:04"), clockOutAt: t("16:00"), breaks: [], schedule, lateGraceMinutes: 5 });
    expect(r.lateMinutes).toBe(0);
    expect(r.earlyOutMinutes).toBe(120);
    expect(r.undertimeMinutes).toBe(480 - 416);
  });

  it("open break is closed at clock-out", () => {
    const r = computeAttendance({ clockInAt: t("09:00"), clockOutAt: t("10:00"), breaks: [{ start: "2026-11-25T09:30:00+08:00" }] });
    expect(r.breakMinutes).toBe(30);
    expect(r.workedMinutes).toBe(30);
  });

  it("geofence & IP helpers", () => {
    expect(Math.round(distanceMeters(14.5995, 120.9842, 14.5995, 120.9852))).toBeGreaterThan(100);
    expect(ipInCidrs("192.168.1.42", ["192.168.1.0/24"])).toBe(true);
    expect(ipInCidrs("::ffff:192.168.1.42", ["192.168.1.0/24"])).toBe(true);
    expect(ipInCidrs("192.168.2.1", ["192.168.1.0/24"])).toBe(false);
    expect(ipInCidrs("2001:db8::1", ["0.0.0.0/0"])).toBe(false);
  });
});

describe("stock deductions (BOM + modifiers + UoM)", () => {
  const products = new Map<string, ProductStockInfo>([
    ["latte", { id: "latte", trackStock: true, isRecipe: true, baseUnitId: "pc", recipe: [{ ingredientId: "beans", unitId: "g", quantity: "18" }, { ingredientId: "milk", unitId: "L", quantity: "0.2" }] }],
    ["beans", { id: "beans", trackStock: true, isRecipe: false, baseUnitId: "g", recipe: [] }],
    ["milk", { id: "milk", trackStock: true, isRecipe: false, baseUnitId: "ml", recipe: [] }],
    ["cookie", { id: "cookie", trackStock: true, isRecipe: false, baseUnitId: "pc", recipe: [] }],
    ["service", { id: "service", trackStock: false, isRecipe: false, baseUnitId: "pc", recipe: [] }],
  ]);
  const conv = [{ fromUnitId: "L", toUnitId: "ml", factor: "1000" }];

  it("expands recipes with unit conversion and modifier consumption", () => {
    const deltas = expandDeductions(
      [
        { lineId: "l1", productId: "latte", quantity: "2", modifiers: [{ stockProductId: "beans", stockQuantity: "18" }] },
        { lineId: "l2", productId: "cookie", quantity: "3", modifiers: [] },
        { lineId: "l3", productId: "service", quantity: "1", modifiers: [] },
      ],
      products,
      conv,
      { inventoryEnabled: true, recipesEnabled: true },
    );
    const totals = totalsByProduct(deltas);
    expect(totals.get("beans")!.toString()).toBe("72");
    expect(totals.get("milk")!.toString()).toBe("400");
    expect(totals.get("cookie")!.toString()).toBe("3");
    expect(totals.has("service")).toBe(false);
  });

  it("recipes off => recipe product deducts itself; inventory off => nothing", () => {
    const line = [{ lineId: "l1", productId: "latte", quantity: "1", modifiers: [] }];
    expect(expandDeductions(line, products, conv, { inventoryEnabled: true, recipesEnabled: false })).toEqual([
      { productId: "latte", movementType: "SALE", quantity: new Dec(1), orderLineId: "l1" },
    ]);
    expect(expandDeductions(line, products, conv, { inventoryEnabled: false, recipesEnabled: true })).toEqual([]);
  });

  it("inverse conversion and missing conversion", () => {
    expect(convert(new Dec(500), "ml", "L", conv).toString()).toBe("0.5");
    expect(() => convert(new Dec(1), "g", "ml", conv)).toThrow(StockConfigError);
  });
});

describe("X/Z reading aggregation", () => {
  const order = (n: number, total: string, vat: string, vatable: string) => ({
    receiptNumber: BigInt(n),
    grossAmount: total,
    discountTotal: "0",
    scPwdDiscountTotal: "0",
    vatableSales: vatable,
    vatAmount: vat,
    vatExemptSales: "0",
    zeroRatedSales: "0",
    totalAmount: total,
  });

  it("nets voids and refunds; expected cash follows drawer flows", () => {
    const r = computeReading({
      completed: [order(1, "112.00", "12.00", "100.00"), order(2, "224.00", "24.00", "200.00"), order(3, "56.00", "6.00", "50.00")],
      voided: [order(3, "56.00", "6.00", "50.00")],
      refunds: [{ amount: "112.00", vatAmount: "12.00", tenders: [{ method: "CASH", amount: "112.00", affectsDrawer: true }] }],
      payments: [
        { method: "CASH", amountApplied: "112.00" },
        { method: "GATEWAY", amountApplied: "224.00" },
        { method: "CASH", amountApplied: "56.00" },
      ],
      cashMovements: [
        { type: "CASH_IN", amount: "500.00" },
        { type: "CASH_OUT", amount: "56.00" }, // void reversal
        { type: "NO_SALE_OPEN", amount: "0" },
      ],
      openingFloat: "1000.00",
    });
    expect(r.netSales.toFixed(2)).toBe("224.00");
    expect(r.vatAmount.toFixed(2)).toBe("24.00");
    expect(r.vatableSales.toFixed(2)).toBe("300.00");
    expect(r.beginningReceipt).toBe(1n);
    expect(r.endingReceipt).toBe(3n);
    expect(r.paymentsByMethod.GATEWAY.toFixed(2)).toBe("224.00");
    // 1000 + 168 cash sales - 112 cash refund + 500 in - 56 out
    expect(r.expectedCash!.toFixed(2)).toBe("1500.00");
    expect(r.noSaleCount).toBe(1);
  });
});
