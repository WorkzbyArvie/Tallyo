"use client";

import Link from "next/link";
import { useState } from "react";
import { AuthShell } from "@/components/auth/auth-shell";
import { api, ApiError } from "@/components/pos/api";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/forgot", { body: { email } });
      setDone(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not send the email");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Reset your password" subtitle={done ? undefined : "We'll email you a link to choose a new one."} footer={<Link href="/admin/login" className="underline underline-offset-4">Back to log in</Link>}>
      {done ? (
        <p className="text-muted-foreground">
          If an account exists for <strong className="text-foreground">{email}</strong>, a reset link is on its way. It expires in 1 hour. Check your spam folder too.
        </p>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Field label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus error={error} />
          <Button type="submit" variant="charge" size="lg" disabled={busy || !email}>
            {busy ? "Sending…" : "Send reset link"}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
