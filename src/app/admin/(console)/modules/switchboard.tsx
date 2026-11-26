"use client";

import { Lock } from "lucide-react";
import { useState } from "react";
import { ErrorText, Toggle, useAction } from "@/components/admin/client";
import { api } from "@/components/pos/api";

interface ModuleRow {
  key: string;
  label: string;
  enabled: boolean;
  entitled: boolean;
  version: number;
  description: string | null;
  requiredPlan: string | null;
  dependsOnLabels: string[];
}

export function ModuleSwitchboard({ modules }: { modules: ModuleRow[] }) {
  const { busy, error, call } = useAction();
  const [pending, setPending] = useState<string | null>(null);

  const toggle = async (m: ModuleRow, enabled: boolean) => {
    setPending(m.key);
    // Optimistic version: if another admin changed it meanwhile, the server answers 409.
    await call(() => api("/api/admin/modules", { body: { key: m.key, enabled, expectedVersion: m.version } }));
    setPending(null);
  };

  return (
    <div className="flex flex-col gap-4">
      <ErrorText error={error} />
      <ul className="grid gap-3 md:grid-cols-2">
        {modules.map((m) => (
          <li key={m.key} className="rounded-lg border border-border bg-card px-4 py-2">
            {m.key === "POS_CORE" ? (
              <div className="py-2">
                <p className="font-semibold">{m.label}</p>
                <p className="text-sm text-muted-foreground">Always on.</p>
              </div>
            ) : (
              <Toggle
                label={m.label}
                checked={m.enabled}
                disabled={busy || (!m.entitled && !m.enabled) || pending === m.key}
                onChange={(v) => void toggle(m, v)}
                description={[
                  m.description,
                  m.dependsOnLabels.length ? `Needs: ${m.dependsOnLabels.join(", ")}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || undefined}
              />
            )}
            {!m.entitled ? (
              <p className="flex items-center gap-1.5 pb-2 text-sm font-semibold text-warning">
                <Lock className="size-4" aria-hidden /> {m.requiredPlan ? `Available on ${m.requiredPlan} or as an add-on` : "Not available on your plan"}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
