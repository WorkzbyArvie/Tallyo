"use client";

import { MonitorSmartphone } from "lucide-react";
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
    setBusy(true);
    setError(null);
    try {
      await api("/api/pos/pair", { body: { deviceToken: token.trim() } });
      router.replace("/pos");
    } catch (e) {
      setError(e instanceof ApiError && e.code === "UNAUTHENTICATED" ? "That token isn't valid or was revoked. Ask the owner for a new one." : e instanceof ApiError ? e.message : "Could not pair");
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
        <MonitorSmartphone className="size-10" aria-hidden />
        <div>
          <h1 className="font-heading text-2xl font-semibold">Set up this register</h1>
          <p className="mt-1 text-muted-foreground">Paste the device token from Back-office → Terminals. You only do this once per device.</p>
        </div>
        <Field label="Device token" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} autoFocus error={error} />
        <Button type="submit" variant="primary" size="lg" disabled={busy || token.trim().length < 20}>
          Pair this device
        </Button>
      </form>
    </main>
  );
}
