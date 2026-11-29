"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AuthShell } from "@/components/auth/auth-shell";
import { MatchHint, PasswordField, PasswordGuidelines, passwordRules } from "@/components/auth/password-field";
import { api, ApiError } from "@/components/pos/api";
import { Button } from "@/components/ui/button";

/**
 * Landing page for Supabase email links (default template / implicit flow). The token is
 * in the URL fragment, which browsers never send to servers. We read it once, wipe it from
 * the address bar, and hand it to our server, which verifies it with Supabase.
 */
export default function AuthCallbackPage() {
  const [state, setState] = useState<{ kind: "working" } | { kind: "error"; message: string } | { kind: "reset"; token: string }>({ kind: "working" });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.hash.slice(1));
    window.history.replaceState(null, "", window.location.pathname);
    const err = params.get("error_description");
    const token = params.get("access_token");
    if (err || !token) {
      setState({ kind: "error", message: err ?? "This link is invalid or has expired." });
      return;
    }
    if (params.get("type") === "recovery") {
      setState({ kind: "reset", token });
      return;
    }
    void api<{ next: string }>("/api/auth/token", { body: { accessToken: token } })
      .then((r) => window.location.replace(r.next))
      .catch((e) => setState({ kind: "error", message: e instanceof ApiError ? e.message : "Could not verify the link." }));
  }, []);

  if (state.kind === "reset") return <NewPassword token={state.token} />;
  if (state.kind === "error") {
    return (
      <AuthShell title="Link problem" subtitle={state.message}>
        <div className="flex flex-col gap-3">
          <Link href="/admin/login" className="inline-flex h-12 items-center justify-center rounded-full bg-primary font-semibold text-primary-foreground">
            Go to log in
          </Link>
          <Link href="/forgot" className="text-center text-sm underline underline-offset-4">
            Reset my password
          </Link>
        </div>
      </AuthShell>
    );
  }
  return (
    <AuthShell title="Verifying…" subtitle="One moment while we confirm your email.">
      <div className="flex justify-center py-4">
        <Loader2 className="size-8 animate-spin text-charge" aria-label="Verifying" />
      </div>
    </AuthShell>
  );
}

function NewPassword({ token }: { token: string }) {
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rules = passwordRules(pw);

  const submit = async () => {
    setError(null);
    if (!rules.every((r) => r.ok)) return setError("Your password doesn't meet all the requirements yet");
    if (pw !== confirm) return setError("Passwords don't match");
    setBusy(true);
    try {
      const r = await api<{ next: string }>("/api/auth/reset", { body: { accessToken: token, password: pw } });
      window.location.replace(r.next);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not update the password");
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Choose a new password">
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <PasswordField label="New password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} maxLength={72} required autoFocus />
        <PasswordGuidelines password={pw} />
        <div className="flex flex-col gap-1.5">
          <PasswordField label="Confirm new password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} maxLength={72} required error={error} />
          <MatchHint password={pw} confirm={confirm} />
        </div>
        <Button type="submit" variant="charge" size="lg" disabled={busy}>
          {busy ? "Saving…" : "Save and log in"}
        </Button>
      </form>
    </AuthShell>
  );
}
