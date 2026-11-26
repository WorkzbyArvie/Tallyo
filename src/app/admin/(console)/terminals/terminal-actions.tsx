"use client";

import { Check, Copy, Plus } from "lucide-react";
import { useState } from "react";
import { ErrorText, selectCls, useAction } from "@/components/admin/client";
import { api } from "@/components/pos/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";

export function PairTerminal({ branches }: { branches: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [paired, setPaired] = useState(false);
  const { busy, error, setError, call } = useAction();

  const reset = () => {
    setName("");
    setCode("");
    setToken(null);
    setCopied(false);
    setPaired(false);
    setError(null);
  };

  const create = async () => {
    const res = await call(() => api<{ terminalId: string; deviceToken: string }>("/api/admin/terminals", { body: { branchId, name: name.trim(), code: code.trim() } }));
    if (res) setToken(res.deviceToken);
  };

  /** One-click pairing: make THIS browser the register (sets the device cookie). */
  const pairHere = async () => {
    if (!token) return;
    const ok = await call(() => api("/api/pos/pair", { body: { deviceToken: token } }), { refresh: false });
    if (ok) setPaired(true);
  };

  return (
    <>
      <Button
        variant="primary"
        onClick={() => {
          reset();
          setOpen(true);
        }}
      >
        <Plus aria-hidden /> Add register
      </Button>
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent title={token ? "Register created" : "Add a register"} description={token ? "Copy the token now. It is shown only once." : "Creates a device token for one register."}>
          {token ? (
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-2 rounded-lg bg-muted p-3">
                <code className="min-w-0 flex-1 break-all text-sm">{token}</code>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Copy token"
                  onClick={async () => {
                    await navigator.clipboard.writeText(token);
                    setCopied(true);
                  }}
                >
                  {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                </Button>
              </div>
              <p className="text-sm text-muted-foreground">On the register device, open <strong>/pos/setup</strong> and paste this token. Or, if you are on that device now:</p>
              {paired ? (
                <a href="/pos" className="inline-flex h-14 items-center justify-center rounded-lg bg-charge px-5 text-lg font-semibold text-charge-foreground">
                  This browser is now the register. Open it →
                </a>
              ) : (
                <Button variant="charge" size="lg" onClick={pairHere} disabled={busy}>
                  Use this browser as the register
                </Button>
              )}
              <ErrorText error={error} />
            </div>
          ) : (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Counter 2" required maxLength={80} autoFocus />
              <Field label="Short code" hint="Printed on receipts and order numbers, e.g. C2" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required maxLength={10} />
              <label className="flex flex-col gap-1.5 text-sm font-semibold">
                Branch
                <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className={selectCls}>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <ErrorText error={error} />
              <Button type="submit" variant="primary" size="lg" disabled={busy || !name.trim() || !code.trim()}>
                {busy ? "Creating…" : "Create register"}
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

export function RevokeTerminal({ id, name }: { id: string; name: string }) {
  const [confirm, setConfirm] = useState(false);
  const { busy, error, call } = useAction();
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
        Revoke
      </Button>
      <Dialog open={confirm} onOpenChange={(o) => !busy && setConfirm(o)}>
        <DialogContent title={`Revoke ${name}?`} description="The device is signed out immediately and needs a new token to sell again. Its sales history and receipt numbers are kept.">
          <div className="flex flex-col gap-3">
            <ErrorText error={error} />
            <div className="grid grid-cols-2 gap-3">
              <Button size="lg" onClick={() => setConfirm(false)} disabled={busy}>
                Cancel
              </Button>
              <Button
                size="lg"
                variant="destructive"
                disabled={busy}
                onClick={async () => {
                  if (await call(() => api(`/api/admin/terminals/${id}`, { method: "DELETE" }))) setConfirm(false);
                }}
              >
                Revoke
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
