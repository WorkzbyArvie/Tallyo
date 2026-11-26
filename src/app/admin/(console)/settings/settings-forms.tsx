"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { ErrorText, Toggle, useAction } from "@/components/admin/client";
import { Badge, Card, fmtDateTime } from "@/components/admin/ui";
import { api } from "@/components/pos/api";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { cn } from "@/lib/utils";

interface SettingsValues {
  businessName: string;
  tin: string;
  receiptHeader: string;
  receiptFooter: string;
  idleLockSeconds: number;
  pinMaxAttempts: number;
  pinLockoutSeconds: number;
  requireClockInForRegister: boolean;
  blindCloseRequired: boolean;
  allowNegativeStock: boolean;
}

export function SettingsForm({ initial, fixed }: { initial: SettingsValues; fixed: { vatRegistered: boolean; priceMode: string; vatRate: string; scPwdRate: string } }) {
  const [v, setV] = useState(initial);
  const [saved, setSaved] = useState(false);
  const { busy, error, setError, call } = useAction();
  const set = <K extends keyof SettingsValues>(k: K, value: SettingsValues[K]) => {
    setSaved(false);
    setV((s) => ({ ...s, [k]: value }));
  };
  const int = (s: string) => (s === "" ? 0 : Number.parseInt(s, 10) || 0);

  const save = async () => {
    if (v.idleLockSeconds < 30) return setError("Auto-lock must be at least 30 seconds");
    const ok = await call(() =>
      api("/api/admin/settings", {
        method: "PUT",
        body: { ...v, tin: v.tin.trim() || null, receiptHeader: v.receiptHeader.trim() || null, receiptFooter: v.receiptFooter.trim() || null },
      }),
    );
    if (ok) setSaved(true);
  };

  return (
    <Card title="Business & register">
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="Business name" value={v.businessName} onChange={(e) => set("businessName", e.target.value)} required maxLength={80} />
        <Field label="TIN" hint="Printed on receipts." value={v.tin} onChange={(e) => set("tin", e.target.value)} maxLength={20} />
        <Field label="Receipt header" hint="e.g. address and contact number" value={v.receiptHeader} onChange={(e) => set("receiptHeader", e.target.value)} maxLength={300} />
        <Field label="Receipt footer" hint="e.g. Thank you! Wi-Fi: …" value={v.receiptFooter} onChange={(e) => set("receiptFooter", e.target.value)} maxLength={300} />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Auto-lock after (seconds)" type="number" min={30} max={3600} value={v.idleLockSeconds} onChange={(e) => set("idleLockSeconds", int(e.target.value))} />
          <Field label="Wrong PINs before lockout" type="number" min={3} max={10} value={v.pinMaxAttempts} onChange={(e) => set("pinMaxAttempts", int(e.target.value))} />
          <Field label="Lockout (seconds)" type="number" min={60} max={3600} value={v.pinLockoutSeconds} onChange={(e) => set("pinLockoutSeconds", int(e.target.value))} />
        </div>
        <div className="divide-y divide-border">
          <Toggle label="Require clock-in to use the register" checked={v.requireClockInForRegister} onChange={(x) => set("requireClockInForRegister", x)} />
          <Toggle label="Blind shift close" description="Cashiers count the drawer before seeing the expected amount." checked={v.blindCloseRequired} onChange={(x) => set("blindCloseRequired", x)} />
          <Toggle label="Allow selling below zero stock" description="Off: the register refuses a sale that would make stock negative." checked={v.allowNegativeStock} onChange={(x) => set("allowNegativeStock", x)} />
        </div>
        <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">
          Tax setup (changed only with your accountant, never mid-period): {fixed.vatRegistered ? "VAT-registered" : "Non-VAT"} · prices {fixed.priceMode === "VAT_INCLUSIVE" ? "include" : "exclude"} VAT · VAT{" "}
          {(Number(fixed.vatRate) * 100).toFixed(0)}% · SC/PWD discount {(Number(fixed.scPwdRate) * 100).toFixed(0)}%.
        </p>
        <ErrorText error={error} />
        <Button type="submit" variant="primary" size="lg" disabled={busy}>
          {busy ? "Saving…" : saved ? "Saved" : "Save settings"}
        </Button>
      </form>
    </Card>
  );
}

export function GatewayForm({ webhookUrl, configured }: { webhookUrl: string; configured: { isLive: boolean; publicKey: string | null; updatedAt: string }[] }) {
  const [isLive, setIsLive] = useState(false);
  const [publicKey, setPublicKey] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const { busy, error, call } = useAction();

  const save = async () => {
    const ok = await call(() => api("/api/admin/gateway", { method: "PUT", body: { provider: "PAYMONGO", isLive, publicKey: publicKey.trim() || null, secretKey: secretKey.trim(), webhookSecret: webhookSecret.trim() } }));
    if (ok) {
      setSecretKey("");
      setWebhookSecret("");
      setSaved(true);
    }
  };

  return (
    <Card title="PayMongo (QR Ph)">
      <div className="flex flex-col gap-4">
        <ul className="flex flex-wrap gap-2" aria-label="Configured keys">
          {[false, true].map((live) => {
            const c = configured.find((x) => x.isLive === live);
            return (
              <li key={String(live)}>
                <Badge tone={c ? "good" : "muted"}>
                  {live ? "Live" : "Test"} keys: {c ? `saved ${fmtDateTime(c.updatedAt)}` : "not set"}
                </Badge>
              </li>
            );
          })}
        </ul>
        <div>
          <p className="text-sm font-semibold">1. In the PayMongo dashboard, add a webhook with this URL</p>
          <div className="mt-1.5 flex items-center gap-2 rounded-lg bg-muted p-2">
            <code className="min-w-0 flex-1 break-all text-sm">{webhookUrl}</code>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Copy webhook URL"
              onClick={async () => {
                await navigator.clipboard.writeText(webhookUrl);
                setCopied(true);
              }}
            >
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            </Button>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">Events: payment.paid, payment.failed, qrph.expired, payment.refunded, payment.refund.updated.</p>
        </div>
        <p className="text-sm font-semibold">2. Paste the keys</p>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Mode">
          {[false, true].map((live) => (
            <button
              key={String(live)}
              type="button"
              role="radio"
              aria-checked={isLive === live}
              onClick={() => setIsLive(live)}
              className={cn("h-12 cursor-pointer rounded-lg border-2 font-semibold", isLive === live ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted")}
            >
              {live ? "Live" : "Test"}
            </button>
          ))}
        </div>
        <Field label="Public key (optional)" value={publicKey} onChange={(e) => setPublicKey(e.target.value)} autoComplete="off" spellCheck={false} placeholder={isLive ? "pk_live_…" : "pk_test_…"} />
        <Field label="Secret key" type="password" value={secretKey} onChange={(e) => setSecretKey(e.target.value)} autoComplete="off" placeholder={isLive ? "sk_live_…" : "sk_test_…"} />
        <Field label="Webhook signing secret" type="password" value={webhookSecret} onChange={(e) => setWebhookSecret(e.target.value)} autoComplete="off" placeholder="whsk_…" />
        <p className="text-sm text-muted-foreground">Keys are encrypted before they are stored and are never shown again. Saving replaces the previous {isLive ? "live" : "test"} keys.</p>
        <ErrorText error={error} />
        <Button variant="primary" size="lg" disabled={busy || !secretKey || !webhookSecret} onClick={save}>
          {busy ? "Saving…" : saved ? "Saved" : `Save ${isLive ? "live" : "test"} keys`}
        </Button>
      </div>
    </Card>
  );
}
