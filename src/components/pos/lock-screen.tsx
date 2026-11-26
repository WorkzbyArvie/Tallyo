"use client";

import { ArrowLeft, Clock, Coffee, LogIn, LogOut, UserRound } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { api, ApiError } from "./api";
import { checkPinOffline, rememberPin } from "./offline/verifier";
import { PinPad } from "./pin-pad";
import { useToast } from "./toast";
import type { Bootstrap, SessionStaff, StaffSummary } from "./types";

type Mode = "signin" | "CLOCK_IN" | "CLOCK_OUT" | "BREAK_START" | "BREAK_END";

const ATTENDANCE_ACTIONS: { mode: Exclude<Mode, "signin">; label: string; icon: typeof LogIn }[] = [
  { mode: "CLOCK_IN", label: "Clock in", icon: LogIn },
  { mode: "BREAK_START", label: "Start break", icon: Coffee },
  { mode: "BREAK_END", label: "End break", icon: Clock },
  { mode: "CLOCK_OUT", label: "Clock out", icon: LogOut },
];

/**
 * Locked state of the register: pick yourself, enter PIN. Attendance punches happen here
 * too (each punch is verified by the staff member's own PIN, no session is opened).
 */
export function LockScreen({
  boot,
  online,
  sessionHolder,
  onUnlocked,
}: {
  boot: Bootstrap;
  online: boolean;
  /** Staff member still holding the server session on this device (offline unlock). */
  sessionHolder: SessionStaff | null;
  onUnlocked: (s: SessionStaff) => void;
}) {
  const toast = useToast();
  const [selected, setSelected] = useState<StaffSummary | null>(null);
  const [mode, setMode] = useState<Mode>("signin");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const attendanceOn = boot.modules.includes("ATTENDANCE");

  const reset = () => {
    setSelected(null);
    setPin("");
    setError(null);
    setMode("signin");
  };

  const submit = async () => {
    if (!selected || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!online) {
        // Offline: only the cashier who still holds this register's session can unlock,
        // verified against the PIN verifier saved on this device at their last sign-in.
        if (mode !== "signin") throw new ApiError("NETWORK", "Clock-in and breaks need a connection. Try again when online.", 0);
        if (!sessionHolder || sessionHolder.id !== selected.id) {
          throw new ApiError("NETWORK", sessionHolder ? `Offline: only ${sessionHolder.displayName} can unlock until the connection returns.` : "Offline: signing in needs a connection.", 0);
        }
        if (!(await checkPinOffline(selected.id, pin))) throw new ApiError("UNAUTHENTICATED", "Incorrect PIN", 401);
        onUnlocked(sessionHolder);
        return;
      }
      if (mode === "signin") {
        const res = await api<{ staff: SessionStaff }>("/api/pos/session", { body: { staffId: selected.id, pin } });
        await rememberPin(res.staff.id, pin).catch(() => undefined);
        onUnlocked(res.staff);
        return;
      }
      await api("/api/pos/attendance", { body: { action: mode, staffId: selected.id, pin, idempotencyKey: crypto.randomUUID() } });
      const label = ATTENDANCE_ACTIONS.find((a) => a.mode === mode)!.label;
      toast("success", `${label}: ${selected.displayName} at ${new Date().toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" })}`);
      reset();
    } catch (e) {
      setPin("");
      if (e instanceof ApiError) {
        if (e.code === "LOCKED" && typeof e.details?.lockedUntil === "string") {
          setError(`Too many wrong PINs. Try again at ${new Date(e.details.lockedUntil).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" })}.`);
        } else if (e.code === "UNAUTHENTICATED") setError("Incorrect PIN");
        else if (e.code === "NETWORK" && e.message === "No connection to the server") setError("No connection. Check the network and try again.");
        else setError(e.message);
      } else setError("Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-dvh flex-col bg-background">
      <header className="flex items-center justify-between gap-4 border-b border-border px-6 py-4">
        <div>
          <p className="font-heading text-xl font-semibold">{boot.tenant.name}</p>
          <p className="text-sm text-muted-foreground">
            {boot.branch.name} · {boot.terminal.name}
          </p>
        </div>
        <p className={cn("rounded-full px-3 py-1 text-sm font-semibold", online ? "bg-muted text-foreground" : "bg-warning-surface text-warning")}>{online ? "Online" : "Offline"}</p>
      </header>

      <div className="flex flex-1 flex-col items-center justify-center gap-8 p-6">
        {!selected ? (
          <>
            <h1 className="font-heading text-3xl font-semibold">Who&apos;s on the register?</h1>
            {!online ? (
              <p className="rounded-lg bg-warning-surface px-4 py-2 text-center font-semibold text-warning">
                {sessionHolder ? `Offline. ${sessionHolder.displayName} can unlock and keep selling (cash).` : "Offline. Signing in needs a connection."}
              </p>
            ) : null}
            {boot.staff.length === 0 ? (
              <p className="text-muted-foreground">No staff with a PIN are assigned to this branch.</p>
            ) : (
              <ul className="grid w-full max-w-4xl grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {boot.staff.map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => setSelected(s)}
                      className="flex h-24 w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-border bg-card px-3 transition-colors duration-150 hover:bg-muted"
                    >
                      <UserRound className="size-7" aria-hidden />
                      <span className="max-w-full truncate text-lg font-semibold">{s.displayName}</span>
                      <span className="text-xs uppercase tracking-wide text-muted-foreground">{s.role}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <div className="flex w-full max-w-md flex-col items-center gap-6">
            <div className="flex w-full items-center gap-3">
              <Button variant="ghost" size="icon" onClick={reset} aria-label="Back to staff list">
                <ArrowLeft aria-hidden />
              </Button>
              <div className="min-w-0">
                <p className="truncate font-heading text-2xl font-semibold">{selected.displayName}</p>
                <p className="text-sm text-muted-foreground">{mode === "signin" ? "Enter your PIN to sign in" : `Enter your PIN to ${ATTENDANCE_ACTIONS.find((a) => a.mode === mode)!.label.toLowerCase()}`}</p>
              </div>
            </div>

            {attendanceOn ? (
              <div className="grid w-full grid-cols-5 gap-2" role="radiogroup" aria-label="What do you want to do?">
                {[{ mode: "signin" as Mode, label: "Sign in", icon: UserRound }, ...ATTENDANCE_ACTIONS].map((a) => (
                  <button
                    key={a.mode}
                    type="button"
                    role="radio"
                    aria-checked={mode === a.mode}
                    onClick={() => {
                      setMode(a.mode);
                      setPin("");
                      setError(null);
                    }}
                    className={cn(
                      "flex h-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 text-xs font-semibold",
                      mode === a.mode ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted",
                    )}
                  >
                    <a.icon className="size-5" aria-hidden />
                    {a.label}
                  </button>
                ))}
              </div>
            ) : null}

            <p role="alert" className="min-h-6 text-center font-semibold text-destructive">
              {error}
            </p>
            <PinPad value={pin} onChange={setPin} onSubmit={submit} disabled={busy} />
          </div>
        )}
      </div>
    </main>
  );
}
