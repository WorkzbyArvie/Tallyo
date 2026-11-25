"use client";

import { Dec } from "@/domain/money/decimal";
import { computeOrder, type DiscountInput, type OrderResult } from "@/domain/pricing/computeOrder";
import type { Bootstrap, OrderType, Product } from "./types";

/**
 * Local cart. Pricing preview uses the SAME pure engine as the server (decimal.js),
 * so what the cashier sees is what the server computes. The server stays authoritative.
 */
export interface CartLine {
  key: string;
  product: Product;
  quantity: number; // whole units in the POS UI
  modifiers: { id: string; name: string; priceDelta: string }[];
  lineDiscount: DiscountInput | null;
  priceOverride: { unitPrice: string; reason: string } | null;
  note: string | null;
}

export interface Beneficiary {
  type: "SENIOR_CITIZEN" | "PWD";
  name: string;
  idNo: string;
}

export interface CartState {
  lines: CartLine[];
  orderType: OrderType;
  orderDiscount: (DiscountInput & { reason: string }) | null;
  beneficiaries: Beneficiary[];
  guestCount: number;
  /** Server order this cart is saved as (after Charge/Park). */
  orderId: string | null;
  version: number;
  /** Idempotency key for creating the order; renewed whenever the cart changes. */
  createKey: string;
}

export type CartAction =
  | { type: "add"; product: Product; modifiers?: CartLine["modifiers"] }
  | { type: "qty"; key: string; delta: number }
  | { type: "remove"; key: string }
  | { type: "updateLine"; key: string; patch: Partial<Pick<CartLine, "quantity" | "lineDiscount" | "priceOverride" | "note">> }
  | { type: "orderType"; value: OrderType }
  | { type: "orderDiscount"; value: CartState["orderDiscount"] }
  | { type: "scPwd"; beneficiaries: Beneficiary[]; guestCount: number }
  | { type: "saved"; orderId: string; version: number }
  | { type: "load"; state: CartState }
  | { type: "clear"; orderType: OrderType };

export function emptyCart(orderType: OrderType): CartState {
  return { lines: [], orderType, orderDiscount: null, beneficiaries: [], guestCount: 1, orderId: null, version: 0, createKey: crypto.randomUUID() };
}

const sameMods = (a: CartLine["modifiers"], b: CartLine["modifiers"]) => a.length === b.length && a.every((m, i) => m.id === b[i]!.id);

export function cartReducer(state: CartState, action: CartAction): CartState {
  const touched = (s: CartState): CartState => ({ ...s, createKey: crypto.randomUUID() });
  switch (action.type) {
    case "add": {
      const mods = action.modifiers ?? [];
      const existing = state.lines.find((l) => l.product.id === action.product.id && sameMods(l.modifiers, mods) && !l.lineDiscount && !l.priceOverride && !action.product.requiresSerial);
      if (existing) return touched({ ...state, lines: state.lines.map((l) => (l === existing ? { ...l, quantity: l.quantity + 1 } : l)) });
      return touched({ ...state, lines: [...state.lines, { key: crypto.randomUUID(), product: action.product, quantity: 1, modifiers: mods, lineDiscount: null, priceOverride: null, note: null }] });
    }
    case "qty":
      return touched({ ...state, lines: state.lines.flatMap((l) => (l.key !== action.key ? [l] : l.quantity + action.delta <= 0 ? [] : [{ ...l, quantity: l.quantity + action.delta }])) });
    case "remove":
      return touched({ ...state, lines: state.lines.filter((l) => l.key !== action.key) });
    case "updateLine":
      return touched({ ...state, lines: state.lines.map((l) => (l.key === action.key ? { ...l, ...action.patch } : l)) });
    case "orderType":
      return touched({ ...state, orderType: action.value });
    case "orderDiscount":
      return touched({ ...state, orderDiscount: action.value });
    case "scPwd":
      return touched({ ...state, beneficiaries: action.beneficiaries, guestCount: Math.max(action.guestCount, action.beneficiaries.length, 1) });
    case "saved":
      return { ...state, orderId: action.orderId, version: action.version };
    case "load":
      return action.state;
    case "clear":
      return emptyCart(action.orderType);
  }
}

export function previewTotals(state: CartState, settings: Bootstrap["settings"]): OrderResult | null {
  if (!state.lines.length) return null;
  try {
    return computeOrder({
      priceMode: settings.priceMode,
      vatRate: settings.vatRate,
      lines: state.lines.map((l) => ({
        unitPrice: l.priceOverride?.unitPrice ?? l.product.price,
        quantity: String(l.quantity),
        modifiersUnitTotal: l.modifiers.reduce((a, m) => a.plus(new Dec(m.priceDelta)), new Dec(0)),
        taxType: l.product.taxType,
        scPwdEligible: l.product.scPwdEligible,
        ...(l.lineDiscount ? { lineDiscount: l.lineDiscount } : {}),
      })),
      ...(state.orderDiscount ? { orderDiscount: { kind: state.orderDiscount.kind, value: state.orderDiscount.value } as DiscountInput } : {}),
      ...(state.beneficiaries.length ? { scPwd: { qualifiedCount: state.beneficiaries.length, guestCount: state.guestCount, rate: settings.scPwdDiscountRate } } : {}),
    });
  } catch {
    return null;
  }
}

/** Cart -> API payload (decimal strings, server re-prices from the catalog). */
export function toCartPayload(state: CartState) {
  return {
    orderType: state.orderType,
    guestCount: state.guestCount,
    scPwd: state.beneficiaries.length ? { beneficiaries: state.beneficiaries } : null,
    orderDiscount: state.orderDiscount,
    lines: state.lines.map((l) => ({
      productId: l.product.id,
      quantity: String(l.quantity),
      modifierIds: l.modifiers.map((m) => m.id),
      priceOverride: l.priceOverride,
      lineDiscount: l.lineDiscount,
      note: l.note,
    })),
  };
}
