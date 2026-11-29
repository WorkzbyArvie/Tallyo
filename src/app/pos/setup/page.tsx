"use client";

import { MonitorSmartphone } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { api, ApiError } from "@/components/pos/api";

/**
 * One-time device pairing: paste the device token the owner generated for this register
 * (Back office → Terminals). On the device itself the owner can also pair in one click there.
 */
export default function SetupPage() {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const t = token.trim();
    setError(null);
    if (t.length < 20) {
      setError("That's not a device token. Tokens are long codes (about 43 characters) created in Back office → Terminals → Add register.");
      return;
    }
    setBusy(true);
    try {
      await api("/api/pos/pair", { body: { deviceToken: t } });
      router.replace("/pos");
    } catch (e) {
      setError(e instanceof ApiError && e.code === "UNAUTHENTICATED" ? "That token isn't valid or was revoked. Create a new one in Back office → Terminals." : e instanceof ApiError ? e.message : "Could not pair");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="bg-orbit flex min-h-dvh items-center justify-center p-6">
      <form
        className="glass flex w-full max-w-md flex-col gap-5 rounded-2xl border border-border p-6"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <MonitorSmartphone className="size-10" aria-hidden />
        <div>
          <h1 className="font-heading text-2xl font-semibold">Set up this register</h1>
          <p className="mt-1 text-muted-foreground">You only do this once per device.</p>
        </div>
        <ol className="flex list-decimal flex-col gap-1 rounded-xl border border-border bg-background/60 p-4 pl-8 text-sm text-muted-foreground">
          <li>
            Sign in to the{" "}
            <Link href="/admin/terminals" className="font-semibold text-foreground underline underline-offset-4">
              back office
            </Link>{" "}
            as the owner.
          </li>
          <li>Open Terminals → Add register.</li>
          <li>Tap “Use this browser as the register”, or copy the token and paste it below.</li>
        </ol>
        <Field
          label="Device token"
          value={token}
          onChange={(e) => {
            setToken(e.target.value);
            setError(null);
          }}
          autoComplete="off"
          spellCheck={false}
          autoFocus
          placeholder="e.g. SprcJ1ioqCxWRfSgzU6d7_8jNh…"
          error={error}
        />
        <Button type="submit" variant="charge" size="lg" disabled={busy || !token.trim()}>
          {busy ? "Pairing…" : "Pair this device"}
        </Button>
      </form>
    </main>
  );
}
