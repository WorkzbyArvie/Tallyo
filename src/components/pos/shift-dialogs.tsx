"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Dec } from "@/domain/money/decimal";
import { cn, formatPeso } from "@/lib/utils";
import { api, ApiError } from "./api";
import { useOverride } from "./override";
import { useToast } from "./toast";

const MONEY = /^\d{1,9}(\.\d{1,2})?$/;
const DENOMS = ["1000", "500", "200", "100", "50", "20", "10", "5", "1", "0.25"] as const;

export function OpenShiftDialog({ open, onClose, onOpened }: { open: boolean; onClose: () => void; onOpened: () => void }) {
  const [float, setFloat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  useEffect(() => {
    if (open) {
      setFloat("");
      setError(null);
      setKey(crypto.randomUUID());
    }
  }, [open]);

  const submit = async () => {
    if (!MONEY.test(float.trim())) return setError("Enter the cash in the drawer, e.g. 2000");
    setBusy(true);
    try {
      await api("/api/pos/shift?action=open", { body: { idempotencyKey: key, openingFloat: float.trim() } });
      onOpened();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not open the shift");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Open shift" description="Count the starting cash (float) in the drawer.">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Field label="Opening float (₱)" inputMode="decimal" autoFocus value={float} onChange={(e) => setFloat(e.target.value)} error={error} />
          <Button type="submit" variant="charge" size="lg" disabled={busy}>
            Open shift
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * BLIND close: count by denomination; the expected amount is only shown after submitting,
 * and only to staff allowed to see it.
 */
export function CloseShiftDialog({ open, shiftId, onClose, onClosed }: { open: boolean; shiftId: string | null; onClose: () => void; onClosed: () => void }) {
  const run = useOverride();
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ countedCash: string; expectedCash?: string; variance?: string } | null>(null);
  useEffect(() => {
    if (open) {
      setCounts({});
      setError(null);
      setResult(null);
    }
  }, [open]);

  const total = DENOMS.reduce((a, d) => a.plus(new Dec(d).times(/^\d+$/.test(counts[d] ?? "") ? counts[d]! : "0")), new Dec(0));

  const submit = async () => {
    if (!shiftId) return;
    setBusy(true);
    setError(null);
    try {
      const breakdown = Object.fromEntries(DENOMS.map((d) => [d, Number(counts[d] || 0)]));
      const res = await run("Closing the shift", (override) =>
        api<{ countedCash: string; expectedCash?: string; variance?: string }>("/api/pos/shift?action=close", { body: { shiftId, countedCash: total.toFixed(2), countedBreakdown: breakdown, override } }),
      );
      if (res) setResult(res);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not close the shift");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && (result ? onClosed() : onClose())}>
      <DialogContent title={result ? "Shift closed" : "Close shift — count the drawer"} description={result ? undefined : "Count what is physically in the drawer. The system total is shown after you submit."}>
        {result ? (
          <div className="flex flex-col gap-4">
            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="rounded-lg bg-muted p-3">
                <dt className="text-sm text-muted-foreground">Counted</dt>
                <dd className="font-heading text-2xl font-semibold tabular">{formatPeso(result.countedCash)}</dd>
              </div>
              {result.expectedCash !== undefined ? (
                <>
                  <div className="rounded-lg bg-muted p-3">
                    <dt className="text-sm text-muted-foreground">Expected</dt>
                    <dd className="font-heading text-2xl font-semibold tabular">{formatPeso(result.expectedCash)}</dd>
                  </div>
                  <div className={cn("rounded-lg p-3", Number(result.variance) === 0 ? "bg-muted" : "bg-warning-surface text-warning")}>
                    <dt className="text-sm">Over / short</dt>
                    <dd className="font-heading text-2xl font-semibold tabular">{formatPeso(result.variance)}</dd>
                  </div>
                </>
              ) : (
                <p className="text-muted-foreground sm:col-span-2">Your count has been recorded. A manager will review it.</p>
              )}
            </dl>
            <Button variant="primary" size="lg" onClick={onClosed}>
              Done
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {DENOMS.map((d) => (
                <Field
                  key={d}
                  label={d === "0.25" ? "25¢" : `₱${d}`}
                  inputMode="numeric"
                  value={counts[d] ?? ""}
                  onChange={(e) => setCounts((c) => ({ ...c, [d]: e.target.value.replace(/\D/g, "") }))}
                  aria-label={`Number of ${d === "0.25" ? "25 centavo coins" : `${d} peso bills or coins`}`}
                />
              ))}
            </div>
            <p className="flex items-baseline justify-between font-heading text-xl font-semibold">
              Counted total <span className="text-3xl tabular">{formatPeso(total.toFixed(2))}</span>
            </p>
            {error ? (
              <p role="alert" className="font-semibold text-destructive">
                {error}
              </p>
            ) : null}
            <Button variant="primary" size="lg" disabled={busy} onClick={submit}>
              Submit count &amp; close shift
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const CASH_REASONS = [
  ["CHANGE_FUND", "Change fund"],
  ["PICKUP", "Cash pickup"],
  ["PETTY_CASH", "Petty cash"],
  ["PAYOUT", "Payout"],
  ["CORRECTION", "Correction"],
  ["OTHER", "Other"],
] as const;

export function CashMovementDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const run = useOverride();
  const toast = useToast();
  const [type, setType] = useState<"CASH_IN" | "CASH_OUT">("CASH_IN");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState<(typeof CASH_REASONS)[number][0]>("CHANGE_FUND");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setAmount("");
      setNote("");
      setError(null);
    }
  }, [open]);

  const submit = async () => {
    if (!MONEY.test(amount.trim()) || Number(amount) <= 0) return setError("Enter an amount");
    setBusy(true);
    const key = crypto.randomUUID();
    try {
      const res = await run(type === "CASH_IN" ? "Cash in" : "Cash out", (override) =>
        api("/api/pos/shift?action=cash", { body: { idempotencyKey: key, type, amount: amount.trim(), reasonCode: reason, note: note.trim() || null, override } }),
      );
      if (res) {
        toast("success", `${type === "CASH_IN" ? "Cash in" : "Cash out"} ${formatPeso(amount)} recorded`);
        onClose();
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not record");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Cash in / out" description="Money added to or taken from the drawer outside of sales.">
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Direction">
            {(["CASH_IN", "CASH_OUT"] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="radio"
                aria-checked={type === t}
                onClick={() => setType(t)}
                className={cn("h-12 cursor-pointer rounded-lg border-2 font-semibold", type === t ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted")}
              >
                {t === "CASH_IN" ? "Cash in" : "Cash out"}
              </button>
            ))}
          </div>
          <Field label="Amount (₱)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Reason</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {CASH_REASONS.map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  role="radio"
                  aria-checked={reason === code}
                  onClick={() => setReason(code)}
                  className={cn("h-12 cursor-pointer rounded-lg border-2 text-sm font-semibold", reason === code ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted")}
                >
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
          <Field label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
          {error ? (
            <p role="alert" className="font-semibold text-destructive">
              {error}
            </p>
          ) : null}
          <Button variant="primary" size="lg" disabled={busy} onClick={submit}>
            Record
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
