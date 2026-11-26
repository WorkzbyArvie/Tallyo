import { describe, expect, it } from "vitest";
import { DRAWER_KICK, encodeEscPos } from "@/components/pos/printing/escpos";
import { buildKitchenTicket, buildReceipt, layout, toAscii, type ReceiptOrder } from "@/components/pos/printing/receipt";

const order: ReceiptOrder = {
  id: "o1",
  orderNumber: "C1-ABC",
  orderType: "TAKEOUT",
  status: "COMPLETED",
  receiptNumber: "42",
  grossAmount: "320.00",
  discountTotal: "0.00",
  scPwdDiscountTotal: "45.71",
  vatExemptionTotal: "13.72",
  vatableSales: "142.86",
  vatAmount: "17.14",
  vatExemptSales: "100.57",
  zeroRatedSales: "0.00",
  totalAmount: "260.57",
  vatRate: "0.1200",
  completedAt: "2026-11-25T03:00:00.000Z",
  lines: [
    { productName: "Café Latte with a very long descriptive name that must wrap", quantity: "2.000", grossAmount: "320.00", lineTotal: "260.57", taxType: "VATABLE", modifiers: [{ name: "16 oz" }], note: "less ice" },
  ],
  discounts: [{ scope: "SENIOR_CITIZEN", beneficiaryName: "Lola Nena", beneficiaryIdNo: "SC-123" }],
  payments: [{ method: "CASH", status: "CAPTURED", amountApplied: "260.57", amountTendered: "500.00", changeGiven: "239.43", referenceNumber: null }],
};
const ctx = {
  tenant: { name: "Kape Uno", tin: "000-123-456-00000", vatRegistered: true },
  branch: { name: "Main", address: "Makati" },
  terminal: { name: "Counter 1", code: "C1" },
  settings: { receiptHeader: "Line A\nLine B", receiptFooter: "Salamat po!", vatRate: "0.1200" },
  cashier: "Ben",
};

describe("receipt layout", () => {
  it("never exceeds the paper width (half width for big text)", () => {
    for (const width of [32, 42, 48]) {
      for (const l of layout(buildReceipt(order, ctx), width)) {
        expect(l.text.length).toBeLessThanOrEqual(l.big ? Math.floor(width / 2) : width);
      }
    }
  });

  it("right-aligns amounts on pair rows", () => {
    const lines = layout(buildReceipt(order, ctx), 32).map((l) => l.text);
    const change = lines.find((t) => t.startsWith("Change"))!;
    expect(change).toHaveLength(32);
    expect(change.endsWith("239.43")).toBe(true);
  });

  it("carries BIR fields, SC/PWD details and the non-OR disclaimer", () => {
    const text = layout(buildReceipt(order, ctx), 42).map((l) => l.text).join("\n");
    expect(text).toContain("VAT REG TIN: 000-123-456-00000");
    expect(text).toContain("00000042");
    expect(text).toContain("Less: SC/PWD 20%");
    expect(text).toContain("Senior Citizen: Lola Nena");
    expect(text).toContain("ID no.: SC-123");
    expect(text).toContain("NOT VALID");
    expect(text).toContain("FOR CLAIM OF INPUT TAX");
    expect(text).toContain("Cafe Latte"); // accent folded for the printer font
  });

  it("marks offline slips and reprints", () => {
    const off = layout(buildReceipt({ ...order, receiptNumber: null }, ctx, { offlineRef: "OFF-1234ABCD" }), 42).map((l) => l.text).join("\n");
    expect(off).toContain("OFFLINE SALE");
    expect(off).toContain("OFF-1234ABCD");
    expect(off).not.toMatch(/^Receipt no\./m); // no receipt-number row, only the "assigned on sync" note
    expect(layout(buildReceipt(order, ctx, { reprint: true }), 42)[0]!.text).toContain("REPRINT");
  });

  it("kitchen ticket has no prices", () => {
    const text = layout(buildKitchenTicket(order, { terminal: { code: "C1" }, cashier: "Ben" }), 42).map((l) => l.text).join("\n");
    expect(text).toContain("C1-ABC");
    expect(text).toContain("NOTE: less ice");
    expect(text).not.toMatch(/\d+\.\d{2}/);
  });

  it("folds the peso sign and non-ASCII", () => {
    expect(toAscii("₱1,000 – Niño")).toBe("P1,000 - Nino");
  });
});

describe("ESC/POS encoding", () => {
  const bytes = (b: Uint8Array) => Array.from(b);
  const contains = (hay: number[], needle: readonly number[]) => hay.some((_, i) => needle.every((n, j) => hay[i + j] === n));

  it("initializes, cuts, and only kicks the drawer when asked", () => {
    const plain = bytes(encodeEscPos(buildReceipt(order, ctx), 42));
    expect(plain.slice(0, 2)).toEqual([0x1b, 0x40]);
    expect(contains(plain, [0x1d, 0x56, 0x42, 0x00])).toBe(true);
    expect(contains(plain, DRAWER_KICK)).toBe(false);
    const kicked = bytes(encodeEscPos(buildReceipt(order, ctx, { kick: true }), 42));
    expect(contains(kicked, DRAWER_KICK)).toBe(true);
  });

  it("emits 7-bit text only", () => {
    const b = encodeEscPos(buildReceipt(order, ctx), 32);
    // Without a drawer kick every byte (commands and text) is 7-bit.
    expect(Array.from(b).every((x) => x < 0x80)).toBe(true);
  });
});
