"use client";

import { ArrowLeft, Loader2, Printer, Search, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { cn, formatPeso } from "@/lib/utils";
import { api, ApiError } from "./api";
import { useOverride } from "./override";
import type { ReceiptOrder } from "./printing/receipt";
import { useToast } from "./toast";

interface HistoryRow {
  id: string;
  orderNumber: string;
  receiptNumber: string | null;
  status: string;
  totalAmount: string;
  amountRefunded: string;
  createdAt: string;
}
type FullOrder = Omit<ReceiptOrder, "lines"> & { lines: (ReceiptOrder["lines"][number] & { id: string; quantityRefunded: string })[] };
interface RefundResult {
  refundNumber: string;
  amount: string;
  tenders: { method: string; amount: string; status: string }[];
}

const STATUS: Record<string, string> = { COMPLETED: "Completed", PARTIALLY_REFUNDED: "Partly refunded", REFUNDED: "Refunded", VOIDED: "Voided" };
const METHOD: Record<string, string> = { CASH: "cash from the drawer", GATEWAY: "back to the customer's QR Ph / e-wallet", MANUAL_DIGITAL: "by bank / e-wallet transfer (send it manually)" };

/** Finished orders at this branch: reprint a receipt, or refund items (manager PIN if needed). */
export function OrderHistoryDialog({
  open,
  onClose,
  canRefund,
  onReprint,
  onCashRefund,
}: {
  open: boolean;
  onClose: () => void;
  canRefund: boolean;
  onReprint: (o: ReceiptOrder) => Promise<void>;
  onCashRefund: () => void;
}) {
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<FullOrder | null>(null);
  const [mode, setMode] = useState<"view" | "refund">("view");

  const load = async (term = "") => {
    setRows(null);
    setError(null);
    try {
      setRows((await api<{ orders: HistoryRow[] }>(`/api/pos/orders?view=history&q=${encodeURIComponent(term)}`)).orders);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not load orders");
      setRows([]);
    }
  };

  useEffect(() => {
    if (open) {
      setOrder(null);
      setQ("");
      void load();
    }
  }, [open]);

  const openOrder = async (id: string, next: "view" | "refund" = "view") => {
    setError(null);
    try {
      setOrder(await api<FullOrder>(`/api/pos/orders/${id}`));
      setMode(next);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not open the order");
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={order ? `Order ${order.orderNumber}` : "Order history"} description={order ? (order.receiptNumber ? `Receipt no. ${order.receiptNumber}` : undefined) : "Today and yesterday at this branch. Search by receipt or order number for older ones."} className="w-[min(96vw,48rem)]">
        {order ? (
          mode === "refund" ? (
            <RefundForm
              order={order}
              onBack={() => setMode("view")}
              onDone={async (cash) => {
                if (cash) onCashRefund();
                await openOrder(order.id);
                void load(q);
              }}
            />
          ) : (
            <div className="flex flex-col gap-4">
              <Button variant="ghost" className="self-start" onClick={() => setOrder(null)}>
                <ArrowLeft aria-hidden /> All orders
              </Button>
              <ul className="flex flex-col divide-y divide-border">
                {order.lines.map((l) => (
                  <li key={l.id} className="flex justify-between gap-3 py-2">
                    <span>
                      {Number(l.quantity)} × {l.productName}
                      {l.modifiers.length ? <span className="block text-sm text-muted-foreground">{l.modifiers.map((m) => m.name).join(", ")}</span> : null}
                      {Number(l.quantityRefunded) > 0 ? <span className="block text-sm font-semibold text-warning">{Number(l.quantityRefunded)} refunded</span> : null}
                    </span>
                    <span className="tabular">{formatPeso(l.lineTotal)}</span>
                  </li>
                ))}
              </ul>
              <div className="flex justify-between font-heading text-xl font-semibold">
                <span>Total</span>
                <span className="tabular">{formatPeso(order.totalAmount)}</span>
              </div>
              {Number(order.amountRefunded ?? 0) > 0 ? <p className="font-semibold text-warning">Refunded so far: {formatPeso(order.amountRefunded)}</p> : null}
              <div className="grid gap-3 sm:grid-cols-2">
                <Button size="lg" onClick={() => onReprint(order)}>
                  <Printer aria-hidden /> Reprint receipt
                </Button>
                {canRefund && ["COMPLETED", "PARTIALLY_REFUNDED"].includes(order.status) ? (
                  <Button size="lg" variant="destructive" onClick={() => setMode("refund")}>
                    <Undo2 aria-hidden /> Refund items
                  </Button>
                ) : null}
              </div>
            </div>
          )
        ) : (
          <div className="flex flex-col gap-4">
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void load(q.trim());
              }}
            >
              <div className="flex-1">
                <Field label="Receipt or order number" value={q} onChange={(e) => setQ(e.target.value)} inputMode="search" />
              </div>
              <Button type="submit" size="md" aria-label="Search">
                <Search aria-hidden />
              </Button>
            </form>
            {rows === null ? (
              <div className="flex justify-center py-8">
                <Loader2 className="size-8 animate-spin" aria-label="Loading" />
              </div>
            ) : rows.length === 0 ? (
              <p className="py-8 text-center text-muted-foreground">No finished orders found.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {rows.map((o) => (
                  <li key={o.id}>
                    <button type="button" onClick={() => openOrder(o.id)} className="flex min-h-14 w-full cursor-pointer flex-wrap items-center gap-3 py-2 text-left hover:bg-muted">
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{o.receiptNumber ? `#${o.receiptNumber}` : o.orderNumber}</span>
                        <span className="block text-sm text-muted-foreground">
                          {o.orderNumber} · {new Date(o.createdAt).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                        </span>
                      </span>
                      <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", o.status === "COMPLETED" ? "bg-muted" : "bg-warning-surface text-warning")}>{STATUS[o.status] ?? o.status}</span>
                      <span className="w-28 text-right font-heading font-semibold tabular">{formatPeso(o.totalAmount)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {error ? (
          <p role="alert" className="mt-3 font-semibold text-destructive">
            {error}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function RefundForm({ order, onBack, onDone }: { order: FullOrder; onBack: () => void; onDone: (cashOut: boolean) => Promise<void> }) {
  const run = useOverride();
  const toast = useToast();
  const [qty, setQty] = useState<Record<string, number>>({});
  const [reason, setReason] = useState("");
  const [restock, setRestock] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RefundResult | null>(null);
  // Stable per refund attempt: a retry after a dropped connection cannot refund twice.
  const key = useRef(crypto.randomUUID());

  const remaining = (l: FullOrder["lines"][number]) => Number(l.quantity) - Number(l.quantityRefunded);
  const selected = order.lines.filter((l) => (qty[l.id] ?? 0) > 0);

  const submit = async () => {
    if (!selected.length) return setError("Choose what to refund");
    if (reason.trim().length < 3) return setError("Enter a reason (at least 3 characters)");
    setBusy(true);
    setError(null);
    try {
      const res = await run(`Refunding order ${order.orderNumber}`, (override) =>
        api<RefundResult>(`/api/pos/orders/${order.id}/refund`, {
          body: { idempotencyKey: key.current, lines: selected.map((l) => ({ orderLineId: l.id, quantity: String(qty[l.id]) })), reason: reason.trim(), restock, override },
        }),
      );
      if (res) {
        setResult(res);
        toast("success", `Refund ${formatPeso(res.amount)} recorded`);
      }
    } catch (e) {
      if (e instanceof ApiError && e.code !== "NETWORK") key.current = crypto.randomUUID();
      setError(e instanceof ApiError ? e.message : "Refund failed");
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    const cash = result.tenders.filter((t) => t.method === "CASH");
    return (
      <div className="flex flex-col items-center gap-4 py-2 text-center">
        <p className="text-muted-foreground">Refund no. {result.refundNumber}</p>
        <p className="font-heading text-5xl font-bold tabular">{formatPeso(result.amount)}</p>
        <ul className="flex flex-col gap-1">
          {result.tenders.map((t, i) => (
            <li key={i} className="text-lg">
              <span className="font-semibold tabular">{formatPeso(t.amount)}</span> {METHOD[t.method] ?? t.method}
              {t.status === "PENDING" ? " (processing)" : t.status === "FAILED" ? " (failed: refund another way)" : ""}
            </li>
          ))}
        </ul>
        <Button
          variant="primary"
          size="lg"
          className="w-full max-w-sm"
          onClick={() => void onDone(cash.length > 0)}
          autoFocus
        >
          Done
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Button variant="ghost" className="self-start" onClick={onBack} disabled={busy}>
        <ArrowLeft aria-hidden /> Back
      </Button>
      <div className="flex justify-between gap-2">
        <p className="font-semibold">Items to refund</p>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setQty(Object.fromEntries(order.lines.map((l) => [l.id, remaining(l)])))}
          disabled={busy}
        >
          Select all
        </Button>
      </div>
      <ul className="flex flex-col divide-y divide-border">
        {order.lines.map((l) => {
          const max = remaining(l);
          const v = qty[l.id] ?? 0;
          return (
            <li key={l.id} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{l.productName}</span>
                <span className="block text-sm text-muted-foreground">
                  {max > 0 ? `${max} of ${Number(l.quantity)} can be refunded` : "Already fully refunded"} · {formatPeso(l.lineTotal)}
                </span>
              </span>
              <div className="flex items-center gap-1">
                <Button size="icon" variant="outline" aria-label={`Fewer ${l.productName}`} disabled={busy || v <= 0} onClick={() => setQty((s) => ({ ...s, [l.id]: Math.max(0, v - 1) }))}>
                  −
                </Button>
                <span className="w-10 text-center font-heading text-lg font-semibold tabular" aria-live="polite">
                  {v}
                </span>
                <Button size="icon" variant="outline" aria-label={`More ${l.productName}`} disabled={busy || v >= max} onClick={() => setQty((s) => ({ ...s, [l.id]: Math.min(max, v + 1) }))}>
                  +
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      <Field label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} hint="e.g. wrong order, spilled, customer changed mind" />
      <label className="flex min-h-11 cursor-pointer items-center gap-3">
        <input type="checkbox" className="size-5" checked={restock} onChange={(e) => setRestock(e.target.checked)} />
        Put the items back in stock (turn off for spoiled or opened items)
      </label>
      <p className="text-sm text-muted-foreground">The amount is worked out from what the customer actually paid for each item, including discounts. Money goes back the same way it was paid.</p>
      {error ? (
        <p role="alert" className="font-semibold text-destructive">
          {error}
        </p>
      ) : null}
      <Button variant="destructive" size="lg" onClick={submit} disabled={busy || !selected.length}>
        {busy ? "Refunding…" : "Refund selected items"}
      </Button>
    </div>
  );
}
