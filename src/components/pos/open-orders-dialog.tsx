"use client";

import { Ban, Loader2, PlayCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { formatPeso } from "@/lib/utils";
import { api, ApiError } from "./api";
import { useOverride } from "./override";
import { useToast } from "./toast";

interface OpenOrder {
  id: string;
  orderNumber: string;
  status: "OPEN" | "PARKED" | "PARTIALLY_PAID";
  totalAmount: string;
  amountPaid: string;
  createdAt: string;
  version: number;
}

const STATUS_LABEL = { OPEN: "Open", PARKED: "Parked", PARTIALLY_PAID: "Partly paid" } as const;

/** Parked / unfinished orders for this branch: resume or void (void needs a manager). */
export function OpenOrdersDialog({ open, onClose, onResume }: { open: boolean; onClose: () => void; onResume: (orderId: string) => void }) {
  const run = useOverride();
  const toast = useToast();
  const [orders, setOrders] = useState<OpenOrder[] | null>(null);
  const [voiding, setVoiding] = useState<OpenOrder | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setOrders(null);
    try {
      setOrders((await api<{ orders: OpenOrder[] }>("/api/pos/orders")).orders);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not load orders");
      setOrders([]);
    }
  };
  useEffect(() => {
    if (open) {
      setVoiding(null);
      setError(null);
      void load();
    }
  }, [open]);

  const doVoid = async () => {
    if (!voiding || reason.trim().length < 3) return setError("Enter a reason (at least 3 characters)");
    setBusy(true);
    setError(null);
    try {
      const res = await run(`Voiding order ${voiding.orderNumber}`, (override) => api(`/api/pos/orders/${voiding.id}/void`, { body: { reason: reason.trim(), override } }));
      if (res) {
        toast("success", `Order ${voiding.orderNumber} voided`);
        setVoiding(null);
        setReason("");
        await load();
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not void");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={voiding ? `Void ${voiding.orderNumber}?` : "Open orders"} description={voiding ? "Voiding cancels the order. Any cash taken is returned from the drawer." : "Parked and unfinished orders at this branch."}>
        {voiding ? (
          <div className="flex flex-col gap-4">
            <Field label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus maxLength={300} error={error} />
            <div className="grid grid-cols-2 gap-3">
              <Button size="lg" onClick={() => setVoiding(null)} disabled={busy}>
                Keep order
              </Button>
              <Button variant="destructive" size="lg" onClick={doVoid} disabled={busy}>
                Void order
              </Button>
            </div>
          </div>
        ) : orders === null ? (
          <div className="flex justify-center py-8">
            <Loader2 className="size-8 animate-spin" aria-label="Loading" />
          </div>
        ) : orders.length === 0 ? (
          <p className="py-8 text-center text-muted-foreground">No open orders.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {orders.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{o.orderNumber}</p>
                  <p className="text-sm text-muted-foreground">
                    {STATUS_LABEL[o.status]} · {new Date(o.createdAt).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" })}
                    {o.status === "PARTIALLY_PAID" ? ` · paid ${formatPeso(o.amountPaid)}` : ""}
                  </p>
                </div>
                <span className="font-heading text-lg font-semibold tabular">{formatPeso(o.totalAmount)}</span>
                <Button size="md" variant="primary" onClick={() => onResume(o.id)}>
                  <PlayCircle aria-hidden /> Resume
                </Button>
                <Button size="md" variant="ghost" onClick={() => setVoiding(o)} aria-label={`Void order ${o.orderNumber}`}>
                  <Ban aria-hidden /> Void
                </Button>
              </li>
            ))}
          </ul>
        )}
        {!voiding && error ? (
          <p role="alert" className="mt-3 font-semibold text-destructive">
            {error}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
