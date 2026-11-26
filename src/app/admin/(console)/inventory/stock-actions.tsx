"use client";

import { useState } from "react";
import { ErrorText, selectCls, useAction } from "@/components/admin/client";
import { api } from "@/components/pos/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { cn } from "@/lib/utils";

type Kind = "RESTOCK" | "SPOILAGE" | "ADJUSTMENT";
const KINDS: { id: Kind; label: string; help: string }[] = [
  { id: "RESTOCK", label: "Receive stock", help: "Adds to on-hand (deliveries, purchases)." },
  { id: "SPOILAGE", label: "Spoilage / waste", help: "Removes from on-hand." },
  { id: "ADJUSTMENT", label: "Set counted amount", help: "After a physical count: on-hand becomes exactly this number." },
];
const REASONS: Record<Kind, string[]> = {
  RESTOCK: ["DELIVERY", "PURCHASE", "RETURN_TO_STOCK"],
  SPOILAGE: ["EXPIRED", "DAMAGED", "STAFF_MEAL", "SAMPLE"],
  ADJUSTMENT: ["PHYSICAL_COUNT", "CORRECTION"],
};

export function StockActions({ branchId, product }: { branchId: string; product: { id: string; name: string; unit: string; quantity: string; reorderPoint: string | null } }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>("RESTOCK");
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState(REASONS.RESTOCK[0]!);
  const [note, setNote] = useState("");
  const [reorder, setReorder] = useState(product.reorderPoint ?? "");
  // One key per dialog opening: a double-click or retry cannot post the movement twice.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const { busy, error, setError, call } = useAction();

  const show = () => {
    setKind("RESTOCK");
    setReason(REASONS.RESTOCK[0]!);
    setQty("");
    setNote("");
    setReorder(product.reorderPoint ?? "");
    setError(null);
    setKey(crypto.randomUUID());
    setOpen(true);
  };

  const save = async () => {
    if (!/^\d{1,10}(\.\d{1,3})?$/.test(qty)) return setError("Enter a quantity (up to 3 decimals)");
    const ok = await call(() => api("/api/admin/stock", { body: { idempotencyKey: key, branchId, productId: product.id, type: kind, quantity: qty, reasonCode: reason, note: note.trim() || null } }));
    if (ok) setOpen(false);
  };

  const saveReorder = async () => {
    const value = reorder.trim();
    if (value && !/^\d{1,10}(\.\d{1,3})?$/.test(value)) return setError("Reorder point must be a number");
    const ok = await call(() => api("/api/admin/stock", { method: "PUT", body: { branchId, productId: product.id, reorderPoint: value || null } }));
    if (ok) setOpen(false);
  };

  return (
    <>
      <Button size="sm" onClick={show}>
        Adjust
      </Button>
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent title={product.name} description={`On hand: ${product.quantity} ${product.unit}`}>
          <div className="flex flex-col gap-4">
            <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Type of change">
              {KINDS.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  role="radio"
                  aria-checked={kind === k.id}
                  onClick={() => {
                    setKind(k.id);
                    setReason(REASONS[k.id][0]!);
                  }}
                  className={cn("min-h-12 cursor-pointer rounded-lg border-2 px-3 py-2 text-sm font-semibold", kind === k.id ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted")}
                >
                  {k.label}
                </button>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">{KINDS.find((k) => k.id === kind)!.help}</p>
            <Field label={kind === "ADJUSTMENT" ? `Counted quantity (${product.unit})` : `Quantity (${product.unit})`} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} autoFocus />
            <label className="flex flex-col gap-1.5 text-sm font-semibold">
              Reason
              <select value={reason} onChange={(e) => setReason(e.target.value)} className={selectCls}>
                {REASONS[kind].map((r) => (
                  <option key={r} value={r}>
                    {r.replaceAll("_", " ").toLowerCase()}
                  </option>
                ))}
              </select>
            </label>
            <Field label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
            <ErrorText error={error} />
            <Button variant="charge" size="lg" onClick={save} disabled={busy}>
              {busy ? "Saving…" : "Save stock change"}
            </Button>

            <div className="mt-2 flex items-end gap-2 border-t border-border pt-4">
              <div className="flex-1">
                <Field label={`Reorder point (${product.unit})`} hint="Shown as low stock on the dashboard when on-hand drops to this. Leave empty to turn off." inputMode="decimal" value={reorder} onChange={(e) => setReorder(e.target.value)} />
              </div>
              <Button onClick={saveReorder} disabled={busy} className="mb-7">
                Save
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
