"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "./api";
import { useIdle, useOnline } from "./hooks";
import { LockScreen } from "./lock-screen";
import { OverrideProvider } from "./override";
import { ToastProvider } from "./toast";
import type { Bootstrap, SessionStaff } from "./types";
import { Workspace } from "./workspace";

/**
 * Register shell: device must be paired (else -> /pos/setup); staff must sign in by PIN
 * (lock screen); idle auto-lock after settings.idleLockSeconds.
 */
export function PosApp() {
  const router = useRouter();
  const online = useOnline();
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [staff, setStaff] = useState<SessionStaff | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setBoot(await api<Bootstrap>("/api/pos/bootstrap"));
    } catch (e) {
      if (e instanceof ApiError && e.code === "UNAUTHENTICATED") router.replace("/pos/setup");
      else setFatal(e instanceof ApiError ? e.message : "Could not load the register");
    }
  }, [router]);

  useEffect(() => {
    void (async () => {
      await load();
      try {
        setStaff((await api<{ staff: SessionStaff }>("/api/pos/session")).staff);
      } catch {
        setStaff(null);
      }
    })();
  }, [load]);

  const lock = useCallback(async (reason: "manual" | "idle") => {
    setStaff(null);
    await api(`/api/pos/session?reason=${reason}`, { method: "DELETE" }).catch(() => undefined);
  }, []);

  useIdle(boot?.settings.idleLockSeconds ?? 0, staff !== null, () => void lock("idle"));

  if (fatal) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="font-heading text-2xl font-semibold">The register couldn&apos;t start</p>
        <p className="text-muted-foreground">{fatal}</p>
        <Button
          variant="primary"
          size="lg"
          onClick={() => {
            setFatal(null);
            void load();
          }}
        >
          Try again
        </Button>
      </main>
    );
  }
  if (!boot) {
    return (
      <main className="flex min-h-dvh items-center justify-center">
        <Loader2 className="size-10 animate-spin" aria-label="Loading register" />
      </main>
    );
  }

  return (
    <ToastProvider>
      <OverrideProvider staff={boot.staff} currentStaffId={staff?.id ?? null}>
        {staff ? <Workspace boot={boot} staff={staff} online={online} onLock={lock} onRefresh={load} /> : <LockScreen boot={boot} online={online} onUnlocked={setStaff} />}
      </OverrideProvider>
    </ToastProvider>
  );
}
