"use client";

import { ShieldCheck } from "lucide-react";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { ApiError } from "./api";
import { PinPad } from "./pin-pad";
import type { Override, StaffSummary } from "./types";

type RunWithOverride = <T>(action: string, fn: (override: Override | null) => Promise<T>) => Promise<T | null>;
const Ctx = createContext<RunWithOverride>(async () => null);

/**
 * Manager PIN override. `run("Void order", fn)` calls fn(null); if the server answers
 * FORBIDDEN + requiresOverride, a manager picks themselves and enters a PIN, and fn is
 * retried with that override. Wrong PIN keeps the modal open with the server's message.
 * Resolves null if cancelled.
 */
export function OverrideProvider({ staff, currentStaffId, children }: { staff: StaffSummary[]; currentStaffId: string | null; children: ReactNode }) {
  const [state, setState] = useState<{ action: string; error: string | null } | null>(null);
  const [managerId, setManagerId] = useState<string | null>(null);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ fn: (o: Override | null) => Promise<unknown>; resolve: (v: unknown) => void; reject: (e: unknown) => void } | null>(null);

  const approvers = staff.filter((s) => s.id !== currentStaffId && (s.role === "OWNER" || s.role === "MANAGER"));

  const run: RunWithOverride = useCallback(async (action, fn) => {
    try {
      return await fn(null);
    } catch (e) {
      if (!(e instanceof ApiError && e.requiresOverride)) throw e;
      return new Promise((resolve, reject) => {
        pending.current = { fn, resolve: resolve as (v: unknown) => void, reject };
        setManagerId(null);
        setPin("");
        setState({ action, error: null });
      });
    }
  }, []);

  const close = () => {
    pending.current?.resolve(null);
    pending.current = null;
    setState(null);
  };

  const submit = async () => {
    if (!pending.current || !managerId) return;
    setBusy(true);
    try {
      const result = await pending.current.fn({ managerStaffId: managerId, pin });
      pending.current.resolve(result);
      pending.current = null;
      setState(null);
    } catch (e) {
      setPin("");
      if (e instanceof ApiError && (e.code === "UNAUTHENTICATED" || e.code === "LOCKED" || e.requiresOverride)) {
        setState((s) => (s ? { ...s, error: e.code === "UNAUTHENTICATED" ? "Incorrect PIN" : e.message } : s));
      } else {
        pending.current?.reject(e);
        pending.current = null;
        setState(null);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Ctx.Provider value={run}>
      {children}
      <Dialog open={state !== null} onOpenChange={(o) => !o && close()}>
        <DialogContent title="Manager approval" description={state ? `${state.action} needs a manager's PIN.` : undefined} className="w-[min(96vw,32rem)]">
          <div className="flex flex-col items-center gap-5">
            {approvers.length === 0 ? (
              <p className="text-center text-muted-foreground">No other manager is assigned to this branch.</p>
            ) : (
              <fieldset className="w-full">
                <legend className="mb-2 text-sm font-semibold">Approving manager</legend>
                <div className="grid grid-cols-2 gap-2">
                  {approvers.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      aria-pressed={managerId === s.id}
                      onClick={() => {
                        setManagerId(s.id);
                        setPin("");
                      }}
                      className={cn(
                        "flex h-14 cursor-pointer items-center gap-2 rounded-lg border-2 px-3 text-left font-semibold",
                        managerId === s.id ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted",
                      )}
                    >
                      <ShieldCheck className="size-5 shrink-0" aria-hidden />
                      <span className="truncate">{s.displayName}</span>
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
            {state?.error ? (
              <p role="alert" className="font-semibold text-destructive">
                {state.error}
              </p>
            ) : null}
            {managerId ? <PinPad value={pin} onChange={setPin} onSubmit={submit} disabled={busy} label="Manager PIN" /> : null}
          </div>
        </DialogContent>
      </Dialog>
    </Ctx.Provider>
  );
}

export const useOverride = () => useContext(Ctx);
