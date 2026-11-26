"use client";

import { Store } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, ApiError } from "@/components/pos/api";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

export function LoginForm({ devMode }: { devMode: boolean }) {
  const router = useRouter();
  const [email, setEmail] = useState(devMode ? "owner@demo.local" : "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("/api/admin/session", { body: { email: email.trim(), password } });
      router.replace("/admin");
      router.refresh();
    } catch (e) {
      setPassword("");
      setError(e instanceof ApiError ? e.message : "Could not sign in");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="bg-orbit flex min-h-dvh items-center justify-center p-6">
      <form
        className="flex w-full max-w-md flex-col gap-5 rounded-lg border border-border bg-card p-6"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Store className="size-10" aria-hidden />
        <div>
          <p className="flex items-center gap-2 text-sm font-semibold tracking-tight">
            <span className="size-2 rounded-full bg-charge shadow-[0_0_10px_#a3e635]" aria-hidden />
            TALLYO
          </p>
          <h1 className="mt-3 font-heading text-2xl font-semibold">Back office</h1>
          <p className="mt-1 text-muted-foreground">Every sale, shift, and ledger in one tally. Sign in as the owner or a manager.</p>
        </div>
        {devMode ? (
          <p className="rounded-lg bg-warning-surface p-3 text-sm font-semibold text-warning">
            Local demo: sign in with owner@demo.local and the owner PIN (246810) as the password. Real deployments use Supabase Auth.
          </p>
        ) : null}
        <Field label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <Field label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required error={error} />
        <Button type="submit" variant="primary" size="lg" disabled={busy || !email || !password}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
      </form>
    </main>
  );
}
