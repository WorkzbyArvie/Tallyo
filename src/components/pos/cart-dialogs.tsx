"use client";

import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import type { DiscountInput } from "@/domain/pricing/computeOrder";
import { cn, formatPeso } from "@/lib/utils";
import type { Beneficiary, CartLine } from "./cart-store";

const MONEY = /^\d{1,9}(\.\d{1,2})?$/;

function DiscountFields({ value, onChange }: { value: { kind: "PERCENT" | "AMOUNT"; input: string }; onChange: (v: { kind: "PERCENT" | "AMOUNT"; input: string }) => void }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Discount type">
        {(["PERCENT", "AMOUNT"] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={value.kind === k}
            onClick={() => onChange({ kind: k, input: "" })}
            className={cn("h-12 cursor-pointer rounded-lg border-2 font-semibold", value.kind === k ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted")}
          >
            {k === "PERCENT" ? "Percent (%)" : "Amount (₱)"}
          </button>
        ))}
      </div>
      <Field
        label={value.kind === "PERCENT" ? "Discount percent" : "Discount amount (₱)"}
        inputMode="decimal"
        value={value.input}
        onChange={(e) => onChange({ ...value, input: e.target.value })}
        hint={value.kind === "PERCENT" ? "e.g. 10 for 10%" : "e.g. 50 or 50.00"}
      />
    </div>
  );
}

/** "10" -> {PERCENT,"0.1000"}; "50" -> {AMOUNT,"50"}; invalid -> error string. */
function toDiscount(v: { kind: "PERCENT" | "AMOUNT"; input: string }): DiscountInput | string | null {
  const s = v.input.trim();
  if (!s) return null;
  if (!MONEY.test(s)) return "Enter a number";
  if (v.kind === "PERCENT") {
    const n = Number(s);
    if (n <= 0 || n > 100) return "Percent must be between 0 and 100";
    // Fraction with 4 dp, from the string, without float rounding surprises.
    const [i = "0", f = ""] = s.split(".");
    const basisPoints = Number(i) * 100 + Number((f + "00").slice(0, 2));
    return { kind: "PERCENT", value: (basisPoints / 10000).toFixed(4) };
  }
  if (Number(s) <= 0) return "Amount must be more than 0";
  return { kind: "AMOUNT", value: s };
}

export function LineDialog({
  line,
  canOverridePrice,
  onClose,
  onSave,
  onRemove,
}: {
  line: CartLine | null;
  canOverridePrice: boolean;
  onClose: () => void;
  onSave: (patch: Partial<Pick<CartLine, "quantity" | "lineDiscount" | "priceOverride" | "note">>) => void;
  onRemove: () => void;
}) {
  const [qty, setQty] = useState("1");
  const [disc, setDisc] = useState<{ kind: "PERCENT" | "AMOUNT"; input: string }>({ kind: "PERCENT", input: "" });
  const [price, setPrice] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!line) return;
    setQty(String(line.quantity));
    setDisc(
      line.lineDiscount
        ? { kind: line.lineDiscount.kind, input: line.lineDiscount.kind === "PERCENT" ? String(Number(line.lineDiscount.value) * 100) : String(line.lineDiscount.value) }
        : { kind: "PERCENT", input: "" },
    );
    setPrice(line.priceOverride?.unitPrice ?? "");
    setReason(line.priceOverride?.reason ?? "");
    setNote(line.note ?? "");
    setError(null);
  }, [line]);

  if (!line) return null;

  const save = () => {
    const q = Number(qty);
    if (!Number.isInteger(q) || q < 1 || q > 999) return setError("Quantity must be a whole number from 1 to 999");
    const d = toDiscount(disc);
    if (typeof d === "string") return setError(d);
    let priceOverride: CartLine["priceOverride"] = null;
    if (price.trim()) {
      if (!MONEY.test(price.trim())) return setError("Enter a valid price");
      if (!reason.trim()) return setError("A reason is required for a price change");
      priceOverride = { unitPrice: price.trim(), reason: reason.trim() };
    }
    onSave({ quantity: q, lineDiscount: d, priceOverride, note: note.trim() || null });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={line.product.name} description={`Catalog price ${formatPeso(line.product.price)}`}>
        <div className="flex flex-col gap-5">
          <Field label="Quantity" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} />
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-heading text-lg font-semibold">Line discount</legend>
            <DiscountFields value={disc} onChange={setDisc} />
          </fieldset>
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 font-heading text-lg font-semibold">Price change</legend>
            <Field
              label="New unit price (₱)"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              hint={canOverridePrice ? "Leave empty to keep the catalog price" : "Needs a manager's PIN when you charge"}
            />
            {price.trim() ? <Field label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /> : null}
          </fieldset>
          <Field label="Note (kitchen / receipt)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
          {error ? (
            <p role="alert" className="font-semibold text-destructive">
              {error}
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <Button variant="destructive" size="lg" onClick={onRemove}>
              <Trash2 aria-hidden /> Remove
            </Button>
            <Button variant="primary" size="lg" onClick={save}>
              Save
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function OrderDiscountDialog({
  open,
  current,
  onClose,
  onSave,
}: {
  open: boolean;
  current: (DiscountInput & { reason: string }) | null;
  onClose: () => void;
  onSave: (d: (DiscountInput & { reason: string }) | null) => void;
}) {
  const [disc, setDisc] = useState<{ kind: "PERCENT" | "AMOUNT"; input: string }>({ kind: "PERCENT", input: "" });
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setDisc(current ? { kind: current.kind, input: current.kind === "PERCENT" ? String(Number(current.value) * 100) : String(current.value) } : { kind: "PERCENT", input: "" });
    setReason(current?.reason ?? "");
    setError(null);
  }, [open, current]);

  const save = () => {
    const d = toDiscount(disc);
    if (typeof d === "string") return setError(d);
    if (!d) return onSave(null);
    if (!reason.trim()) return setError("Enter a reason (e.g. promo name)");
    onSave({ ...d, reason: reason.trim() });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Order discount" description="Applies to the whole order. Not combined with Senior Citizen / PWD discounts on the same share.">
        <div className="flex flex-col gap-5">
          <DiscountFields value={disc} onChange={setDisc} />
          <Field label="Reason / promo" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
          {error ? (
            <p role="alert" className="font-semibold text-destructive">
              {error}
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <Button size="lg" onClick={() => onSave(null)} disabled={!current}>
              Remove discount
            </Button>
            <Button variant="primary" size="lg" onClick={save}>
              Apply
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ScPwdDialog({
  open,
  beneficiaries,
  guestCount,
  onClose,
  onSave,
}: {
  open: boolean;
  beneficiaries: Beneficiary[];
  guestCount: number;
  onClose: () => void;
  onSave: (b: Beneficiary[], guestCount: number) => void;
}) {
  const [rows, setRows] = useState<Beneficiary[]>([]);
  const [guests, setGuests] = useState("1");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setRows(beneficiaries.length ? beneficiaries : [{ type: "SENIOR_CITIZEN", name: "", idNo: "" }]);
    setGuests(String(Math.max(guestCount, beneficiaries.length, 1)));
    setError(null);
  }, [open, beneficiaries, guestCount]);

  const save = () => {
    const filled = rows.filter((r) => r.name.trim() || r.idNo.trim());
    if (filled.some((r) => !r.name.trim() || !r.idNo.trim())) return setError("Each Senior Citizen / PWD needs a name and ID number");
    const g = Number(guests);
    if (!Number.isInteger(g) || g < Math.max(1, filled.length)) return setError(`Total diners must be at least ${Math.max(1, filled.length)}`);
    onSave(filled.map((r) => ({ ...r, name: r.name.trim(), idNo: r.idNo.trim() })), g);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Senior Citizen / PWD"
        description="20% off and VAT-exempt on eligible items. For shared orders, only the qualified diners' share is discounted. Check the ID before applying."
      >
        <div className="flex flex-col gap-5">
          {rows.map((r, i) => (
            <fieldset key={i} className="flex flex-col gap-3 rounded-lg border-2 border-border p-3">
              <legend className="px-1 font-semibold">Diner {i + 1}</legend>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={`Diner ${i + 1} type`}>
                {(["SENIOR_CITIZEN", "PWD"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={r.type === t}
                    onClick={() => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, type: t } : x)))}
                    className={cn("h-12 cursor-pointer rounded-lg border-2 font-semibold", r.type === t ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted")}
                  >
                    {t === "PWD" ? "PWD" : "Senior Citizen"}
                  </button>
                ))}
              </div>
              <Field label="Full name" value={r.name} onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} maxLength={120} />
              <Field label="ID number" value={r.idNo} onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, idNo: e.target.value } : x)))} maxLength={60} />
              {rows.length > 1 ? (
                <Button variant="ghost" size="sm" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
                  <Trash2 aria-hidden /> Remove diner {i + 1}
                </Button>
              ) : null}
            </fieldset>
          ))}
          <Button onClick={() => setRows((rs) => [...rs, { type: "SENIOR_CITIZEN", name: "", idNo: "" }])}>
            <Plus aria-hidden /> Add another
          </Button>
          <Field label="Total diners sharing this order" inputMode="numeric" value={guests} onChange={(e) => setGuests(e.target.value)} hint="Include everyone eating, not only Senior Citizens / PWD" />
          {error ? (
            <p role="alert" className="font-semibold text-destructive">
              {error}
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <Button size="lg" onClick={() => onSave([], 1)} disabled={!beneficiaries.length}>
              Remove
            </Button>
            <Button variant="primary" size="lg" onClick={save}>
              Apply
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
