import Link from "next/link";
import type { ReactNode } from "react";

/** Shared frame for sign-in / sign-up / recovery screens (Orbit style). */
export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <main className="bg-orbit flex min-h-dvh flex-col items-center justify-center gap-6 p-6">
      <Link href="/" className="flex items-center gap-2 text-sm font-semibold tracking-tight">
        <span className="size-2 rounded-full bg-charge shadow-[0_0_10px_#a3e635]" aria-hidden />
        TALLYO
      </Link>
      <section className="glass w-full max-w-md rounded-2xl border border-border p-6 sm:p-8">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle ? <p className="mt-1 text-muted-foreground">{subtitle}</p> : null}
        <div className="mt-6">{children}</div>
      </section>
      {footer ? <div className="text-sm text-muted-foreground">{footer}</div> : null}
    </main>
  );
}

export const PRESET_OPTIONS = [
  { value: "CAFE_QSR", label: "Café / quick service" },
  { value: "FULL_SERVICE_RESTAURANT", label: "Restaurant" },
  { value: "RETAIL_CONVENIENCE", label: "Retail / convenience store" },
  { value: "GADGET_ELECTRONICS", label: "Gadgets / electronics" },
  { value: "SERVICE_APPOINTMENT", label: "Salon / services" },
  { value: "CUSTOM_HYBRID", label: "Something else" },
] as const;

/** Client-side mirror of the server password rule (server is authoritative). */
export function passwordChecks(pw: string) {
  return [
    { ok: pw.length >= 10, label: "At least 10 characters" },
    { ok: /[A-Za-z]/.test(pw) && /\d/.test(pw), label: "Letters and a number" },
  ];
}
