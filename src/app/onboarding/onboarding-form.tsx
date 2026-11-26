"use client";

import { BadgeCheck } from "lucide-react";
import { useState } from "react";
import { selectCls, Toggle } from "@/components/admin/client";
import { AuthShell, PRESET_OPTIONS } from "@/components/auth/auth-shell";
import { api, ApiError } from "@/components/pos/api";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

export function OnboardingForm({ email, initial }: { email: string; initial: { businessName: string; ownerName: string; preset: string } }) {
  const [f, setF] = useState({ ...initial, branchName: "Main Branch", branchAddress: "", tin: "", pin: "", pin2: "" });
  const [vat, setVat] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  const submit = async () => {
    setError(null);
    if (!/^\d{4,8}$/.test(f.pin)) return setError("Your register PIN must be 4 to 8 digits");
    if (f.pin !== f.pin2) return setError("PINs don't match");
    setBusy(true);
    try {
      const r = await api<{ next: string }>("/api/auth/onboard", {
        body: { businessName: f.businessName, ownerName: f.ownerName, preset: f.preset, pin: f.pin, branchName: f.branchName, branchAddress: f.branchAddress || null, tin: f.tin || null, vatRegistered: vat },
      });
      window.location.replace(r.next);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not create your business");
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Set up your business"
      subtitle={
        <span className="inline-flex items-center gap-1.5">
          <BadgeCheck className="size-4 text-charge" aria-hidden /> {email} verified
        </span>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="Business name" value={f.businessName} onChange={set("businessName")} required maxLength={80} />
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Type of business
          <select value={f.preset} onChange={set("preset")} className={selectCls}>
            {PRESET_OPTIONS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
          <span className="font-normal text-muted-foreground">Turns on the right features. You can change them later under Modules.</span>
        </label>
        <Field label="Your name (shown on the register)" value={f.ownerName} onChange={set("ownerName")} required maxLength={80} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Branch name" value={f.branchName} onChange={set("branchName")} required maxLength={80} />
          <Field label="TIN (optional)" value={f.tin} onChange={set("tin")} maxLength={20} placeholder="000-000-000-00000" />
        </div>
        <Field label="Branch address (optional)" value={f.branchAddress} onChange={set("branchAddress")} maxLength={200} />
        <Toggle label="VAT-registered" description="Turn off if you are a non-VAT business. Ask your accountant if unsure." checked={vat} onChange={setVat} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Your register PIN" type="password" inputMode="numeric" autoComplete="new-password" value={f.pin} onChange={(e) => setF((s) => ({ ...s, pin: e.target.value.replace(/\D/g, "").slice(0, 8) }))} required />
          <Field label="Repeat PIN" type="password" inputMode="numeric" autoComplete="new-password" value={f.pin2} onChange={(e) => setF((s) => ({ ...s, pin2: e.target.value.replace(/\D/g, "").slice(0, 8) }))} required />
        </div>
        <p className="-mt-2 text-sm text-muted-foreground">4 to 8 digits. You use it to unlock the register and approve voids and refunds.</p>
        {error ? (
          <p role="alert" className="text-sm font-semibold text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="charge" size="lg" disabled={busy}>
          {busy ? "Creating your business…" : "Create my business"}
        </Button>
      </form>
    </AuthShell>
  );
}
