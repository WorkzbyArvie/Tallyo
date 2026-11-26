"use client";

import { Banknote, CheckCircle2, Landmark, Loader2, Printer, QrCode, WifiOff } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Dec } from "@/domain/money/decimal";
import { cn, formatPeso } from "@/lib/utils";
import { api, ApiError } from "./api";
import type { GatewayPaymentDto, OrderDto } from "./types";

type Tab = "CASH" | "QR" | "BANK";
const MONEY = /^\d{1,9}(\.\d{1,2})?$/;
const BANK_CHANNELS = ["GCASH", "MAYA", "BANK_TRANSFER", "OTHER"] as const;
const CHANNEL_LABEL: Record<(typeof BANK_CHANNELS)[number], string> = { GCASH: "GCash", MAYA: "Maya", BANK_TRANSFER: "Bank transfer", OTHER: "Other" };
const METHOD_LABEL: Record<string, string> = { CASH: "Cash", GATEWAY: "QR Ph / online", MANUAL_DIGITAL: "Bank / e-wallet" };

/** Quick cash buttons: exact, then the next round amounts above the balance. */
function quickTenders(due: string): string[] {
  const d = new Dec(due);
  const out = new Set<string>([d.toFixed(2)]);
  for (const step of [20, 50, 100, 500, 1000]) {
    const up = d.div(step).ceil().times(step);
    if (up.greaterThan(d)) out.add(up.toFixed(2));
  }
  return [...out].slice(0, 5);
}

export function PaymentDialog({
  order,
  modules,
  online,
  onOrder,
  onPrint,
  onFinished,
  onClose,
}: {
  order: OrderDto;
  modules: string[];
  online: boolean;
  onOrder: (o: OrderDto) => void;
  onPrint: () => Promise<void>;
  onFinished: () => void;
  onClose: () => void;
}) {
  const tabs = useMemo(
    () =>
      [
        modules.includes("CASH_PAYMENTS") && { id: "CASH" as const, label: "Cash", icon: Banknote },
        modules.includes("ONLINE_GATEWAY_PAYMENTS") && { id: "QR" as const, label: "QR Ph", icon: QrCode },
        modules.includes("MANUAL_DIGITAL_PAYMENTS") && { id: "BANK" as const, label: "Bank / e-wallet", icon: Landmark },
      ].filter(Boolean) as { id: Tab; label: string; icon: typeof Banknote }[],
    [modules],
  );
  const [tab, setTab] = useState<Tab>(tabs[0]?.id ?? "CASH");
  const [amount, setAmount] = useState(order.amountDue);
  const [channel, setChannel] = useState<(typeof BANK_CHANNELS)[number]>("GCASH");
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [change, setChange] = useState<string | null>(null);
  const [qr, setQr] = useState<GatewayPaymentDto | null>(null);
  // One idempotency key per attempt: reused if the network drops mid-request, renewed after a definite answer.
  const attemptKey = useRef<string>(crypto.randomUUID());

  const done = order.status === "COMPLETED";
  const due = order.amountDue;

  useEffect(() => {
    setAmount(due);
  }, [due, tab]);

  // Poll the pending QR payment (webhook is primary; this asks the server, which asks PayMongo).
  useEffect(() => {
    if (!qr || qr.status !== "PENDING") return;
    let stop = false;
    const tick = async () => {
      try {
        const res = await api<{ payment: GatewayPaymentDto }>(`/api/pos/payments/${qr.id}`);
        if (stop) return;
        setQr(res.payment);
        if (res.payment.status === "CAPTURED") {
          onOrder(await api<OrderDto>(`/api/pos/orders/${order.id}`));
        } else if (res.payment.status !== "PENDING") {
          setError(res.payment.status === "EXPIRED" ? "QR code expired. Generate a new one." : (res.payment.failureReason ?? "Payment was not completed."));
        }
      } catch {
        /* transient; keep polling */
      }
    };
    const id = setInterval(tick, 3000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [qr, order.id, onOrder]);

  const settle = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      attemptKey.current = crypto.randomUUID();
    } catch (e) {
      if (e instanceof ApiError && e.code !== "NETWORK") attemptKey.current = crypto.randomUUID();
      setError(e instanceof ApiError ? (e.code === "NETWORK" ? "No connection. Check the network and tap again — you won't be charged twice." : e.message) : "Payment failed");
    } finally {
      setBusy(false);
    }
  };

  const payCash = (tendered: string) =>
    settle(async () => {
      if (!MONEY.test(tendered)) throw new ApiError("BAD_REQUEST", "Enter the cash received", 400);
      const res = await api<{ change: string; order: OrderDto }>(`/api/pos/orders/${order.id}/payments`, { body: { method: "CASH", idempotencyKey: attemptKey.current, tendered } });
      setChange(res.change);
      onOrder(res.order);
    });

  const payBank = () =>
    settle(async () => {
      if (!MONEY.test(amount)) throw new ApiError("BAD_REQUEST", "Enter the amount received", 400);
      if (reference.trim().length < 3) throw new ApiError("BAD_REQUEST", "Enter the reference number from the customer's receipt", 400);
      const res = await api<{ order: OrderDto }>(`/api/pos/orders/${order.id}/payments`, {
        body: { method: "MANUAL_DIGITAL", idempotencyKey: attemptKey.current, amount, channel, referenceNumber: reference.trim() },
      });
      setReference("");
      onOrder(res.order);
    });

  const startQr = () =>
    settle(async () => {
      if (!MONEY.test(amount)) throw new ApiError("BAD_REQUEST", "Enter the amount", 400);
      const res = await api<{ payment: GatewayPaymentDto }>(`/api/pos/orders/${order.id}/payments`, { body: { method: "GATEWAY", idempotencyKey: attemptKey.current, amount, gatewayMethod: "qrph" } });
      setQr(res.payment);
    });

  const cancelQr = () =>
    settle(async () => {
      if (!qr) return;
      const res = await api<{ payment: GatewayPaymentDto }>(`/api/pos/payments/${qr.id}`, { method: "DELETE" });
      setQr(res.payment.status === "CAPTURED" ? res.payment : null);
      onOrder(await api<OrderDto>(`/api/pos/orders/${order.id}`));
    });

  const captured = order.payments.filter((p) => ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(p.status));

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && (done ? onFinished() : onClose())}>
      <DialogContent title={done ? "Payment complete" : `Charge ${formatPeso(order.totalAmount)}`} description={`Order ${order.orderNumber}`} className="w-[min(96vw,44rem)]" hideClose={busy}>
        {done ? (
          <div className="flex flex-col items-center gap-4 py-4 text-center">
            <CheckCircle2 className="size-16 text-charge" aria-hidden />
            {change && new Dec(change).greaterThan(0) ? (
              <div>
                <p className="text-lg text-muted-foreground">Change due</p>
                <p className="font-heading text-6xl font-bold tabular" aria-live="assertive">
                  {formatPeso(change)}
                </p>
              </div>
            ) : (
              <p className="font-heading text-2xl font-semibold">Paid in full</p>
            )}
            <p className="text-muted-foreground">Receipt no. {order.receiptNumber}</p>
            <div className="mt-2 flex w-full max-w-sm flex-col gap-2">
              <Button variant="charge" size="xl" onClick={onFinished} autoFocus>
                New sale
              </Button>
              <Button size="lg" onClick={() => void onPrint()}>
                <Printer aria-hidden /> Print receipt
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <dl className="grid grid-cols-3 gap-2 rounded-lg bg-muted p-3 text-center">
              <div>
                <dt className="text-sm text-muted-foreground">Total</dt>
                <dd className="font-heading text-xl font-semibold tabular">{formatPeso(order.totalAmount)}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted-foreground">Paid</dt>
                <dd className="font-heading text-xl font-semibold tabular">{formatPeso(order.amountPaid)}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted-foreground">Balance</dt>
                <dd className="font-heading text-2xl font-bold tabular">{formatPeso(due)}</dd>
              </div>
            </dl>

            {captured.length ? (
              <ul className="flex flex-col gap-1 text-sm" aria-label="Payments received">
                {captured.map((p) => (
                  <li key={p.id} className="flex justify-between">
                    <span>
                      {METHOD_LABEL[p.method]}
                      {p.referenceNumber ? ` · ${p.referenceNumber}` : ""}
                    </span>
                    <span className="tabular">{formatPeso(p.amountApplied)}</span>
                  </li>
                ))}
              </ul>
            ) : null}

            {qr ? null : (
              <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }} role="tablist" aria-label="Payment method">
                {tabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === t.id}
                    onClick={() => {
                      setTab(t.id);
                      setError(null);
                      attemptKey.current = crypto.randomUUID();
                    }}
                    className={cn("flex h-14 cursor-pointer items-center justify-center gap-2 rounded-lg border-2 font-semibold", tab === t.id ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted")}
                  >
                    <t.icon className="size-5" aria-hidden />
                    {t.label}
                  </button>
                ))}
              </div>
            )}

            {tab === "CASH" && !qr ? (
              <div className="flex flex-col gap-3">
                <p className="text-sm font-semibold">Cash received</p>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {quickTenders(due).map((v, i) => (
                    <Button key={v} size="lg" variant={i === 0 ? "primary" : "outline"} disabled={busy} onClick={() => payCash(v)}>
                      <span className="tabular">{i === 0 ? "Exact" : formatPeso(v)}</span>
                    </Button>
                  ))}
                </div>
                <form
                  className="flex items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void payCash(amount.trim());
                  }}
                >
                  <div className="flex-1">
                    <Field label="Other amount (₱)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
                  </div>
                  <Button type="submit" variant="charge" size="md" disabled={busy}>
                    Receive
                  </Button>
                </form>
              </div>
            ) : null}

            {tab === "BANK" && !qr ? (
              <div className="flex flex-col gap-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Channel">
                  {BANK_CHANNELS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={channel === c}
                      onClick={() => setChannel(c)}
                      className={cn("h-12 cursor-pointer rounded-lg border-2 font-semibold", channel === c ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted")}
                    >
                      {CHANNEL_LABEL[c]}
                    </button>
                  ))}
                </div>
                <Field label="Amount (₱)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} hint="Can be less than the balance for a split payment" />
                <Field label="Reference number" value={reference} onChange={(e) => setReference(e.target.value)} autoComplete="off" hint="From the customer's transfer confirmation" />
                <Button variant="charge" size="lg" disabled={busy} onClick={payBank}>
                  Record {formatPeso(amount)}
                </Button>
              </div>
            ) : null}

            {tab === "QR" ? (
              !online ? (
                <p className="flex items-center gap-2 rounded-lg bg-warning-surface p-3 font-semibold text-warning">
                  <WifiOff className="size-5" aria-hidden /> QR payments need a connection. Use cash or bank transfer while offline.
                </p>
              ) : qr ? (
                <div className="flex flex-col items-center gap-3 text-center">
                  {qr.status === "CAPTURED" ? (
                    <p className="flex items-center gap-2 font-heading text-xl font-semibold text-charge">
                      <CheckCircle2 aria-hidden /> Received {formatPeso(qr.amountApplied)}
                    </p>
                  ) : (
                    <>
                      {qr.qrImage ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={qr.qrImage} alt={`QR Ph code for ${formatPeso(qr.amountApplied)}`} className="size-64 rounded-lg bg-white p-2" />
                      ) : (
                        <Loader2 className="size-10 animate-spin" aria-label="Preparing QR code" />
                      )}
                      <p className="font-heading text-2xl font-semibold tabular">{formatPeso(qr.amountApplied)}</p>
                      <p className="flex items-center gap-2 text-muted-foreground" aria-live="polite">
                        <Loader2 className="size-4 animate-spin" aria-hidden /> Waiting for the customer to pay…
                      </p>
                      <Button variant="ghost" onClick={cancelQr} disabled={busy}>
                        Cancel QR
                      </Button>
                    </>
                  )}
                  {qr.status !== "PENDING" ? (
                    <Button onClick={() => setQr(null)} disabled={busy}>
                      {qr.status === "CAPTURED" ? "Continue" : "Try again"}
                    </Button>
                  ) : null}
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <Field label="Amount (₱)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} hint="Can be less than the balance for a split payment" />
                  <Button variant="charge" size="lg" disabled={busy} onClick={startQr}>
                    <QrCode aria-hidden /> Show QR for {formatPeso(amount)}
                  </Button>
                </div>
              )
            ) : null}

            {error ? (
              <p role="alert" className="font-semibold text-destructive">
                {error}
              </p>
            ) : null}
            {!qr && order.amountPaid !== "0" ? <p className="text-sm text-muted-foreground">Closing this keeps the order open as partly paid. Find it under Open orders.</p> : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
