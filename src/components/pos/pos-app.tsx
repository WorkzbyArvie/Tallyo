"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "./api";
import { useIdle, useOnline } from "./hooks";
import { LockScreen } from "./lock-screen";
import { kv } from "./offline/idb";
import { listOutbox, syncOutbox } from "./offline/outbox";
import { OverrideProvider } from "./override";
import { ToastProvider, useToast } from "./toast";
import type { Bootstrap, SessionStaff } from "./types";
import { Workspace } from "./workspace";

const BOOT_KEY = "bootstrap";
const SESSION_KEY = "session";

/**
 * Register shell: device must be paired (else -> /pos/setup); staff must sign in by PIN
 * (lock screen); idle auto-lock after settings.idleLockSeconds.
 *
 * Offline: the last bootstrap (catalog, staff, settings) and the signed-in staff member are
 * cached in IndexedDB, so the register keeps selling and survives a reload without a
 * connection. The service worker (public/sw.js) keeps the app shell available.
 */
export function PosApp() {
  return (
    <ToastProvider>
      <PosShell />
    </ToastProvider>
  );
}

function PosShell() {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [staff, setStaff] = useState<SessionStaff | null>(null);
  /** Who holds the server session on this device (may unlock offline). */
  const [sessionHolder, setSessionHolder] = useState<SessionStaff | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const lockedWhileOffline = useRef(false);
  const staffRef = useRef<SessionStaff | null>(null);
  staffRef.current = staff;

  const load = useCallback(async () => {
    try {
      const b = await api<Bootstrap>("/api/pos/bootstrap");
      setBoot(b);
      void kv.set(BOOT_KEY, b);
    } catch (e) {
      if (e instanceof ApiError && e.code === "UNAUTHENTICATED") {
        void kv.del(BOOT_KEY);
        router.replace("/pos/setup");
        return;
      }
      const cached = e instanceof ApiError && e.code === "NETWORK" ? await kv.get<Bootstrap>(BOOT_KEY) : undefined;
      if (cached) setBoot(cached);
      else setFatal(e instanceof ApiError ? e.message : "Could not load the register");
    }
  }, [router]);

  useEffect(() => {
    if ("serviceWorker" in navigator && window.isSecureContext) void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    void (async () => {
      await load();
      try {
        const s = (await api<{ staff: SessionStaff }>("/api/pos/session")).staff;
        setStaff(s);
        setSessionHolder(s);
        void kv.set(SESSION_KEY, s);
      } catch (e) {
        const cached = e instanceof ApiError && e.code === "NETWORK" ? await kv.get<SessionStaff>(SESSION_KEY) : undefined;
        // Offline reload: start LOCKED; the holder unlocks with their PIN (local verifier).
        setSessionHolder(cached ?? null);
        if (!cached) void kv.del(SESSION_KEY);
        setStaff(null);
      }
    })();
  }, [load]);

  const signedIn = useCallback((s: SessionStaff) => {
    setStaff(s);
    setSessionHolder(s);
    void kv.set(SESSION_KEY, s);
  }, []);

  const lock = useCallback(
    async (reason: "manual" | "idle") => {
      setStaff(null);
      if (!navigator.onLine) {
        // Keep the server session so queued sales sync under the right cashier.
        lockedWhileOffline.current = true;
        return;
      }
      if ((await listOutbox()).some((s) => s.status === "pending")) await syncOutbox();
      await api(`/api/pos/session?reason=${reason}`, { method: "DELETE" }).catch(() => undefined);
      setSessionHolder(null);
      void kv.del(SESSION_KEY);
    },
    [],
  );

  // Back online: send queued sales, then finish a lock that happened while offline.
  useEffect(() => {
    if (!online || !boot) return;
    let stop = false;
    const run = async () => {
      const pending = (await listOutbox()).filter((s) => s.status === "pending").length;
      if (pending) {
        const r = await syncOutbox();
        if (!stop && (r.sent || r.failed)) toast(r.failed ? "error" : "success", `${r.sent} offline sale(s) sent${r.failed ? `, ${r.failed} need attention` : ""}`);
      }
      if (lockedWhileOffline.current && !stop) {
        lockedWhileOffline.current = false;
        if (!staffRef.current) {
          await api("/api/pos/session?reason=manual", { method: "DELETE" }).catch(() => undefined);
          setSessionHolder(null);
          void kv.del(SESSION_KEY);
        }
      }
      if (!stop) void load(); // refresh catalog/shift after reconnecting
    };
    void run();
    const id = setInterval(() => void syncOutbox(), 30_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);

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
    <OverrideProvider staff={boot.staff} currentStaffId={staff?.id ?? null}>
      {staff ? <Workspace boot={boot} staff={staff} online={online} onLock={lock} onRefresh={load} /> : <LockScreen boot={boot} online={online} sessionHolder={sessionHolder} onUnlocked={signedIn} />}
    </OverrideProvider>
  );
}
