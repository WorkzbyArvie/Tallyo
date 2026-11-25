"use client";

import { BadgePercent, Minus, PauseCircle, Plus, ShoppingCart, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { OrderResult } from "@/domain/pricing/computeOrder";
import { cn, formatPeso } from "@/lib/utils";
import type { CartAction, CartState } from "./cart-store";
import type { OrderType } from "./types";

const ORDER_TYPES: { value: OrderType; label: string }[] = [
  { value: "TAKEOUT", label: "Take-out" },
  { value: "DINE_IN", label: "Dine-in" },
  { value: "DELIVERY", label: "Delivery" },
];

export function CartPanel({
  cart,
  totals,
  dispatch,
  onEditLine,
  onDiscount,
  onScPwd,
  onPark,
  onCharge,
  busy,
  canCharge,
  chargeBlockedReason,
  vatLabel,
}: {
  vatLabel: string;
  cart: CartState;
  totals: OrderResult | null;
  dispatch: (a: CartAction) => void;
  onEditLine: (key: string) => void;
  onDiscount: () => void;
  onScPwd: () => void;
  onPark: () => void;
  onCharge: () => void;
  busy: boolean;
  canCharge: boolean;
  chargeBlockedReason: string | null;
}) {
  const items = cart.lines.reduce((a, l) => a + l.quantity, 0);
  return (
    <aside aria-label="Current order" className="flex min-h-0 w-full flex-col border-t border-border bg-card lg:w-[26rem] lg:border-l lg:border-t-0 xl:w-[30rem]">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="font-heading text-lg font-semibold">
          Order {items ? <span className="text-muted-foreground">· {items} item{items === 1 ? "" : "s"}</span> : null}
        </h2>
        <div className="flex rounded-lg bg-muted p-1" role="radiogroup" aria-label="Order type">
          {ORDER_TYPES.map((t) => (
            <button
              key={t.value}
              type="button"
              role="radio"
              aria-checked={cart.orderType === t.value}
              onClick={() => dispatch({ type: "orderType", value: t.value })}
              className={cn("h-9 cursor-pointer rounded-md px-2.5 text-sm font-semibold", cart.orderType === t.value ? "bg-card shadow-sm" : "text-muted-foreground hover:text-foreground")}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {cart.lines.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center text-muted-foreground">
          <ShoppingCart className="size-10" aria-hidden />
          <p>Tap a product or scan a barcode to start an order.</p>
        </div>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
          {cart.lines.map((l, i) => {
            const t = totals?.lines[i];
            return (
              <li key={l.key} className="flex items-center gap-2 px-4 py-3">
                <button type="button" onClick={() => onEditLine(l.key)} className="min-w-0 flex-1 cursor-pointer rounded-md text-left hover:bg-muted" aria-label={`Edit ${l.product.name}`}>
                  <span className="block truncate font-semibold">{l.product.name}</span>
                  {l.modifiers.length ? <span className="block truncate text-sm text-muted-foreground">{l.modifiers.map((m) => m.name).join(", ")}</span> : null}
                  {l.priceOverride ? <span className="block text-sm font-semibold text-warning">Price changed: {formatPeso(l.priceOverride.unitPrice)}</span> : null}
                  {t && t.lineDiscountAmount.greaterThan(0) ? <span className="block text-sm text-muted-foreground tabular">Discount −{formatPeso(t.lineDiscountAmount.toFixed(2))}</span> : null}
                  {l.note ? <span className="block truncate text-sm italic text-muted-foreground">“{l.note}”</span> : null}
                </button>
                <div className="flex items-center gap-1">
                  <Button variant="muted" size="icon" className="size-11" onClick={() => dispatch({ type: "qty", key: l.key, delta: -1 })} aria-label={`One less ${l.product.name}`}>
                    <Minus aria-hidden />
                  </Button>
                  <span className="w-8 text-center font-heading text-lg font-semibold tabular" aria-label={`Quantity ${l.quantity}`}>
                    {l.quantity}
                  </span>
                  <Button variant="muted" size="icon" className="size-11" onClick={() => dispatch({ type: "qty", key: l.key, delta: 1 })} aria-label={`One more ${l.product.name}`}>
                    <Plus aria-hidden />
                  </Button>
                </div>
                <span className="w-24 text-right font-semibold tabular">{t ? formatPeso(t.lineTotal.toFixed(2)) : "—"}</span>
              </li>
            );
          })}
        </ul>
      )}

      <div className="border-t border-border px-4 py-3">
        <dl className="flex flex-col gap-1 text-sm">
          {totals && totals.discountTotal.greaterThan(0) ? (
            <div className="flex justify-between">
              <dt>Discount{cart.orderDiscount ? ` (${cart.orderDiscount.reason})` : ""}</dt>
              <dd className="tabular">−{formatPeso(totals.discountTotal.toFixed(2))}</dd>
            </div>
          ) : null}
          {totals && totals.scPwdDiscountTotal.greaterThan(0) ? (
            <div className="flex justify-between">
              <dt>
                SC/PWD 20% ({cart.beneficiaries.length} of {cart.guestCount})
              </dt>
              <dd className="tabular">−{formatPeso(totals.scPwdDiscountTotal.toFixed(2))}</dd>
            </div>
          ) : null}
          {totals && totals.vatExemptionTotal.greaterThan(0) ? (
            <div className="flex justify-between text-muted-foreground">
              <dt>VAT exemption</dt>
              <dd className="tabular">−{formatPeso(totals.vatExemptionTotal.toFixed(2))}</dd>
            </div>
          ) : null}
          <div className="flex justify-between text-muted-foreground">
            <dt>{vatLabel}</dt>
            <dd className="tabular">{formatPeso(totals?.vatAmount.toFixed(2) ?? "0")}</dd>
          </div>
        </dl>
        <div className="mt-2 flex items-baseline justify-between">
          <span className="font-heading text-xl font-semibold">Total</span>
          <span className="font-heading text-3xl font-bold tabular">{formatPeso(totals?.totalAmount.toFixed(2) ?? "0")}</span>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <Button onClick={onScPwd} disabled={!cart.lines.length} aria-pressed={cart.beneficiaries.length > 0} className={cn(cart.beneficiaries.length && "border-primary")}>
            <UserCheck aria-hidden /> SC/PWD
          </Button>
          <Button onClick={onDiscount} disabled={!cart.lines.length} aria-pressed={!!cart.orderDiscount} className={cn(cart.orderDiscount && "border-primary")}>
            <BadgePercent aria-hidden /> Discount
          </Button>
          <Button onClick={onPark} disabled={!cart.lines.length || busy}>
            <PauseCircle aria-hidden /> Park
          </Button>
        </div>
        {chargeBlockedReason && cart.lines.length ? <p className="mt-2 text-sm font-semibold text-warning">{chargeBlockedReason}</p> : null}
        <Button variant="charge" size="xl" className="mt-3 w-full" disabled={!cart.lines.length || busy || !canCharge} onClick={onCharge}>
          {busy ? "Saving…" : <>Charge <span className="tabular">{formatPeso(totals?.totalAmount.toFixed(2) ?? "0")}</span></>}
        </Button>
      </div>
    </aside>
  );
}
