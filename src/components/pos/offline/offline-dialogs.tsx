"use client";

import { CheckCircle2, CloudOff, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Dec } from "@/domain/money/decimal";
import type { OrderResult } from "@/domain/pricing/computeOrder";
import { applyCashTender } from "@/domain/pricing/settlement";
import { formatPeso } from "@/lib/utils";
import { toCartPayload, type CartState } from "../cart-store";
import type { ReceiptOrder } from "../printing/receipt";
import type { Bootstrap, SessionStaff } from "../types";
import { dismissOutbox, enqueueSale, listOutbox, offlineRef, onOutboxChange, retryOutbox, syncOutbox, type OutboxSale } from "./outbox";

const MONEY = /^\d{1,9}(\.\d{1,2})?$/;

function quickTenders(due: string): string[] {
  const d = new Dec(due);
  const out = new Set<string>([d.toFixed(2)]);
  for (const step of [20, 50, 100, 500, 1000]) {
    const up = d.div(step).ceil().times(step);
    if (up.greaterThan(d)) out.add(up.toFixed(2));
  }
  return [...out].slice(0, 5);
}

/**
 * Why a cart cannot be sold offline (null = OK). Offline sales are cash only and must not
 * need anything the server would have to approve (manager PIN, serials, a saved order).
 */
export function offlineBlocker(cart: CartState, boot: Bootstrap, staff: SessionStaff): string | null {
  if (!boot.modules.includes("OFFLINE_MODE")) return "You're offline. Offline selling is turned off for this business.";
  if (!boot.modules.includes("CASH_PAYMENTS")) return "You're offline. Offline sales need cash payments turned on.";
  if (boot.modules.includes("SHIFT_MANAGEMENT") && !boot.shift) return "You're offline and no shift is open.";
  if (cart.orderId) return "You're offline. A saved or resumed order can only be finished online.";
  if (cart.lines.some((l) => l.priceOverride)) return "You're offline. Price changes need a connection (manager approval).";
  if (cart.lines.some((l) => l.product.requiresSerial)) return "You're offline. Serial-numbered items need a connection.";
  const can = (p: string) => staff.permissions.includes(p);
  if (cart.lines.some((l) => l.lineDiscount) && !can("order.discount.line")) return "You're offline. This discount needs manager approval.";
  if (cart.orderDiscount && !can("order.discount.order")) return "You're offline. This discount needs manager approval.";
  if (cart.beneficiaries.length && !can("order.discount.scpwd")) return "You're offline. SC/PWD needs manager approval.";
  return null;
}

/** Cash sale while offline: queued in IndexedDB, change computed with the same money engine. */
export function OfflineChargeDialog({
  cart,
  totals,
  staff,
  onPrint,
  onFinished,
  onClose,
}: {
  cart: CartState;
  totals: OrderResult;
  staff: SessionStaff;
  onPrint: (o: ReceiptOrder, ref: string) => Promise<void>;
  onFinished: () => void;
  onClose: () => void;
}) {
  const due = totals.totalAmount.toFixed(2);
  const [amount, setAmount] = useState(due);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ change: string; ref: string } | null>(null);

  const receive = async (tendered: string) => {
    if (!MONEY.test(tendered)) return setError("Enter the cash received");
    if (new Dec(tendered).lessThan(new Dec(due))) return setError("Offline sales must be paid in full in cash");
    setBusy(true);
    setError(null);
    try {
      const { change } = applyCashTender(tendered, due);
      const id = crypto.randomUUID();
      const ref = offlineRef(id);
      const createdAt = new Date().toISOString();
      const payload = { ...toCartPayload(cart), note: `Offline sale ${ref} by ${staff.displayName}` };
      await enqueueSale({ id, createdAt, staffId: staff.id, staffName: staff.displayName, orderKey: cart.createKey, paymentKey: crypto.randomUUID(), cart: payload, tendered, total: due });
      setDone({ change: change.toFixed(2), ref });
      const slip: ReceiptOrder = {
        id,
        orderNumber: ref,
        orderType: cart.orderType,
        status: "COMPLETED",
        receiptNumber: null,
        createdAt,
        completedAt: createdAt,
        grossAmount: totals.grossAmount.toFixed(2),
        discountTotal: totals.discountTotal.toFixed(2),
        scPwdDiscountTotal: totals.scPwdDiscountTotal.toFixed(2),
        vatExemptionTotal: totals.vatExemptionTotal.toFixed(2),
        vatableSales: totals.vatableSales.toFixed(2),
        vatAmount: totals.vatAmount.toFixed(2),
        vatExemptSales: totals.vatExemptSales.toFixed(2),
        zeroRatedSales: totals.zeroRatedSales.toFixed(2),
        totalAmount: due,
        lines: cart.lines.map((l, i) => ({
          productName: l.product.name,
          quantity: String(l.quantity),
          grossAmount: totals.lines[i]?.grossAmount.toFixed(2) ?? "0",
          lineTotal: totals.lines[i]?.lineTotal.toFixed(2) ?? "0",
          taxType: l.product.taxType,
          note: l.note,
          modifiers: l.modifiers.map((m) => ({ name: m.name })),
        })),
        discounts: cart.beneficiaries.map((b) => ({ scope: b.type, beneficiaryName: b.name, beneficiaryIdNo: b.idNo })),
        payments: [{ method: "CASH", status: "CAPTURED", amountApplied: due, amountTendered: new Dec(tendered).toFixed(2), changeGiven: change.toFixed(2), referenceNumber: null }],
      };
      void onPrint(slip, ref);
    } catch {
      setError("Could not save the sale on this device. Do not hand over goods; try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && (done ? onFinished() : onClose())}>
      <DialogContent title={done ? "Saved offline" : `Charge ${formatPeso(due)} (offline)`} description={done ? `Reference ${done.ref}` : "Cash only. The sale is stored on this device and sent when the connection returns."} className="w-[min(96vw,40rem)]">
        {done ? (
          <div className="flex flex-col items-center gap-4 py-4 text-center">
            <CheckCircle2 className="size-16 text-charge" aria-hidden />
            {new Dec(done.change).greaterThan(0) ? (
              <div>
                <p className="text-lg text-muted-foreground">Change due</p>
                <p className="font-heading text-6xl font-bold tabular" aria-live="assertive">
                  {formatPeso(done.change)}
                </p>
              </div>
            ) : (
              <p className="font-heading text-2xl font-semibold">Paid in full</p>
            )}
            <p className="text-muted-foreground">The official receipt number is assigned when this register syncs.</p>
            <Button variant="charge" size="xl" className="mt-2 w-full max-w-sm" onClick={onFinished} autoFocus>
              New sale
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="flex items-center gap-2 rounded-lg bg-warning-surface p-3 font-semibold text-warning">
              <CloudOff className="size-5" aria-hidden /> Offline
            </p>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {quickTenders(due).map((v, i) => (
                <Button key={v} size="lg" variant={i === 0 ? "primary" : "outline"} disabled={busy} onClick={() => receive(v)}>
                  <span className="tabular">{i === 0 ? "Exact" : formatPeso(v)}</span>
                </Button>
              ))}
            </div>
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void receive(amount.trim());
              }}
            >
              <div className="flex-1">
                <Field label="Other amount (₱)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </div>
              <Button type="submit" variant="charge" size="md" disabled={busy}>
                Receive
              </Button>
            </form>
            {error ? (
              <p role="alert" className="font-semibold text-destructive">
                {error}
              </p>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Pending / failed offline sales on this device. */
export function useOutbox() {
  const [items, setItems] = useState<OutboxSale[]>([]);
  useEffect(() => {
    const load = () => void listOutbox().then(setItems);
    load();
    return onOutboxChange(load);
  }, []);
  return useMemo(() => ({ items, pending: items.filter((i) => i.status === "pending").length, problems: items.filter((i) => i.status !== "pending").length }), [items]);
}

export function SyncDialog({ open, onClose, online, canResolve }: { open: boolean; onClose: () => void; online: boolean; canResolve: boolean }) {
  const { items } = useOutbox();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const sync = async () => {
    setBusy(true);
    setMsg(null);
    const r = await syncOutbox();
    setMsg(`${r.sent} sent${r.failed ? `, ${r.failed} need attention` : ""}${r.remaining ? `, ${r.remaining} still waiting` : ""}.`);
    setBusy(false);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Offline sales" description="Sales saved on this device while it was offline.">
        <div className="flex flex-col gap-4">
          {items.length === 0 ? (
            <p className="py-6 text-center text-muted-foreground">Everything is sent.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {items.map((s) => (
                <li key={s.id} className="flex flex-col gap-1 py-2">
                  <div className="flex justify-between gap-2">
                    <span className="font-semibold">{offlineRef(s.id)}</span>
                    <span className="tabular">{formatPeso(s.total)}</span>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {new Date(s.createdAt).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · {s.staffName} ·{" "}
                    {s.status === "pending" ? "waiting to send" : s.status === "review" ? "sent, needs review" : "rejected"}
                  </p>
                  {s.error ? <p className="text-sm font-semibold text-destructive">{s.error}</p> : null}
                  {s.status !== "pending" && canResolve ? (
                    <div className="flex gap-2">
                      {s.status === "failed" ? (
                        <Button size="sm" onClick={() => void retryOutbox(s.id)}>
                          Retry
                        </Button>
                      ) : null}
                      <Button size="sm" variant="ghost" onClick={() => void dismissOutbox(s.id)}>
                        {s.status === "review" ? "Done, remove" : "Remove (handled manually)"}
                      </Button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {msg ? <p role="status" className="font-semibold">{msg}</p> : null}
          <Button variant="primary" size="lg" onClick={sync} disabled={busy || !online || !items.some((i) => i.status === "pending")}>
            <RefreshCw className={busy ? "animate-spin" : ""} aria-hidden /> {online ? "Send now" : "Waiting for connection"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
