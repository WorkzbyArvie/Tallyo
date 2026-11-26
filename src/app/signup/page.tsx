"use client";

import { Check, MailCheck, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { selectCls } from "@/components/admin/client";
import { AuthShell, passwordChecks, PRESET_OPTIONS } from "@/components/auth/auth-shell";
import { api, ApiError } from "@/components/pos/api";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { cn } from "@/lib/utils";

export default function SignUpPage() {
  const [f, setF] = useState({ businessName: "", ownerName: "", email: "", password: "", confirm: "", preset: "CAFE_QSR" });
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ email: string; devVerifyUrl?: string } | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const checks = passwordChecks(f.password);

  const submit = async () => {
    setError(null);
    if (!checks.every((c) => c.ok)) return setError("Choose a stronger password");
    if (f.password !== f.confirm) return setError("Passwords don't match");
    if (!accept) return setError("Please accept the terms to continue");
    setBusy(true);
    try {
      const res = await api<{ devVerifyUrl?: string }>("/api/auth/signup", {
        body: { email: f.email, password: f.password, businessName: f.businessName, ownerName: f.ownerName, preset: f.preset, acceptTerms: true },
      });
      setSent({ email: f.email.trim().toLowerCase(), ...(res.devVerifyUrl ? { devVerifyUrl: res.devVerifyUrl } : {}) });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not create the account");
    } finally {
      setBusy(false);
    }
  };

  if (sent) return <CheckInbox email={sent.email} devVerifyUrl={sent.devVerifyUrl} />;

  return (
    <AuthShell title="Create your Tallyo account" subtitle="14-day free trial. No card needed." footer={<>Already have an account? <Link href="/admin/login" className="font-semibold text-foreground underline underline-offset-4">Log in</Link></>}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="Business name" value={f.businessName} onChange={set("businessName")} required maxLength={80} autoComplete="organization" />
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Type of business
          <select value={f.preset} onChange={set("preset")} className={selectCls}>
            {PRESET_OPTIONS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <Field label="Your name" value={f.ownerName} onChange={set("ownerName")} required maxLength={80} autoComplete="name" />
        <Field label="Work email" type="email" value={f.email} onChange={set("email")} required autoComplete="email" />
        <div className="flex flex-col gap-2">
          <Field label="Password" type="password" value={f.password} onChange={set("password")} required autoComplete="new-password" maxLength={72} />
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="Password requirements">
            {checks.map((c) => (
              <li key={c.label} className={cn("flex items-center gap-1", c.ok ? "text-charge" : "text-muted-foreground")}>
                {c.ok ? <Check className="size-4" aria-hidden /> : <X className="size-4" aria-hidden />} {c.label}
              </li>
            ))}
          </ul>
        </div>
        <Field label="Confirm password" type="password" value={f.confirm} onChange={set("confirm")} required autoComplete="new-password" maxLength={72} />
        <label className="flex cursor-pointer items-start gap-3 text-sm">
          <input type="checkbox" className="mt-0.5 size-5" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
          <span className="text-muted-foreground">
            I agree to the <Link href="/legal/terms" className="text-foreground underline underline-offset-4">Terms of Service</Link> and{" "}
            <Link href="/legal/privacy" className="text-foreground underline underline-offset-4">Privacy Policy</Link>.
          </span>
        </label>
        {error ? (
          <p role="alert" className="text-sm font-semibold text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="charge" size="lg" disabled={busy}>
          {busy ? "Creating account…" : "Create account"}
        </Button>
      </form>
    </AuthShell>
  );
}

function CheckInbox({ email, devVerifyUrl }: { email: string; devVerifyUrl?: string | undefined }) {
  const [cooldown, setCooldown] = useState(60);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const resend = async () => {
    setMsg(null);
    try {
      await api("/api/auth/resend", { body: { email } });
      setMsg("Sent. Check your inbox and spam folder.");
      setCooldown(60);
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : "Could not resend");
    }
  };

  return (
    <AuthShell title="Check your inbox" footer={<Link href="/admin/login" className="underline underline-offset-4">Back to log in</Link>}>
      <div className="flex flex-col items-center gap-4 text-center">
        <span className="glow-lime flex size-14 items-center justify-center rounded-full bg-charge/10 text-charge">
          <MailCheck className="size-7" aria-hidden />
        </span>
        <p className="text-muted-foreground">
          We sent a confirmation link to <strong className="text-foreground">{email}</strong>. Open it on this device to verify your email and set up your business. The link expires in 24 hours.
        </p>
        {devVerifyUrl ? (
          <a href={devVerifyUrl} className="w-full rounded-full bg-warning-surface px-4 py-3 text-sm font-semibold text-warning">
            Local demo (no email service): click here to verify
          </a>
        ) : null}
        <Button variant="outline" onClick={resend} disabled={cooldown > 0}>
          {cooldown > 0 ? `Resend email in ${cooldown}s` : "Resend email"}
        </Button>
        {msg ? (
          <p role="status" className="text-sm">
            {msg}
          </p>
        ) : null}
      </div>
    </AuthShell>
  );
}
