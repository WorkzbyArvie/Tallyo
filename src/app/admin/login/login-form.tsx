"use client";

import Link from "next/link";
import { useState } from "react";
import { AuthShell } from "@/components/auth/auth-shell";
import { PasswordField } from "@/components/auth/password-field";
import { api, ApiError } from "@/components/pos/api";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

export function LoginForm({ devMode, notice }: { devMode: boolean; notice: string | null }) {
  const [email, setEmail] = useState(devMode ? "owner@demo.local" : "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [resent, setResent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    setUnconfirmed(false);
    setResent(null);
    try {
      const r = await api<{ next: string }>("/api/admin/session", { body: { email: email.trim(), password } });
      window.location.replace(r.next);
    } catch (e) {
      setPassword("");
      setUnconfirmed(e instanceof ApiError && e.details?.emailNotConfirmed === true);
      setError(e instanceof ApiError ? e.message : "Could not sign in");
      setBusy(false);
    }
  };

  const resend = async () => {
    try {
      await api("/api/auth/resend", { body: { email: email.trim() } });
      setResent("Confirmation email sent. Check your inbox and spam folder.");
    } catch (e) {
      setResent(e instanceof ApiError ? e.message : "Could not resend");
    }
  };

  return (
    <AuthShell
      title="Log in to Tallyo"
      subtitle="Every sale, shift, and ledger in one tally."
      footer={
        <>
          New to Tallyo?{" "}
          <Link href="/signup" className="font-semibold text-foreground underline underline-offset-4">
            Create an account
          </Link>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {notice ? <p className="rounded-xl bg-warning-surface p-3 text-sm font-semibold text-warning">{notice}</p> : null}
        {devMode ? (
          <p className="rounded-xl bg-warning-surface p-3 text-sm font-semibold text-warning">Local demo: use owner@demo.local with the owner PIN (246810) as the password. Live deployments use Supabase Auth.</p>
        ) : null}
        <Field label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <div className="flex flex-col gap-1.5">
          <PasswordField label="Password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <Link href="/forgot" className="self-end text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">
            Forgot password?
          </Link>
        </div>
        {error ? (
          <p role="alert" className="text-sm font-semibold text-destructive">
            {error}
          </p>
        ) : null}
        {unconfirmed ? (
          <Button type="button" variant="outline" onClick={resend}>
            Resend confirmation email
          </Button>
        ) : null}
        {resent ? (
          <p role="status" className="text-sm">
            {resent}
          </p>
        ) : null}
        <Button type="submit" variant="charge" size="lg" disabled={busy || !email || !password}>
          {busy ? "Logging in…" : "Log in"}
        </Button>
      </form>
    </AuthShell>
  );
}
