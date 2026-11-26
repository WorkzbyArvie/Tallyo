import type { ReactNode } from "react";
import { cn, formatPeso } from "@/lib/utils";

/** Server-safe presentational pieces for back-office pages (no client JS). */

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="font-heading text-2xl font-semibold">{title}</h1>
        {description ? <p className="mt-1 text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function Card({ title, children, className, actions }: { title?: string; children: ReactNode; className?: string; actions?: ReactNode }) {
  return (
    <section className={cn("rounded-lg border border-border bg-card", className)}>
      {title ? (
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <h2 className="font-heading text-lg font-semibold">{title}</h2>
          {actions}
        </div>
      ) : null}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "warning" | "charge" }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={cn("mt-1 font-heading text-2xl font-semibold tabular", tone === "warning" && "text-warning", tone === "charge" && "text-charge")}>{value}</p>
      {hint ? <p className="mt-1 text-sm text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** Horizontally scrollable table wrapper (no page-level horizontal scroll on phones). */
export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: string | false }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
        <thead className="bg-muted text-muted-foreground">
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col" className="whitespace-nowrap px-3 py-2.5 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {children}
          {empty ? (
            <tr>
              <td colSpan={head.length} className="px-3 py-10 text-center text-muted-foreground">
                {empty}
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

export const td = "px-3 py-2.5 align-top";
export const tdNum = "px-3 py-2.5 text-right align-top tabular whitespace-nowrap";

const BADGE: Record<string, string> = {
  good: "bg-charge/15 text-charge",
  warn: "bg-warning-surface text-warning",
  bad: "bg-destructive/15 text-destructive",
  muted: "bg-muted text-muted-foreground",
};

export function Badge({ tone = "muted", children }: { tone?: keyof typeof BADGE; children: ReactNode }) {
  return <span className={cn("inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold", BADGE[tone])}>{children}</span>;
}

const ORDER_TONE: Record<string, keyof typeof BADGE> = {
  COMPLETED: "good",
  PARTIALLY_REFUNDED: "warn",
  REFUNDED: "bad",
  VOIDED: "bad",
  PARTIALLY_PAID: "warn",
  OPEN: "muted",
  PARKED: "muted",
};
const ORDER_LABEL: Record<string, string> = {
  COMPLETED: "Completed",
  PARTIALLY_REFUNDED: "Partly refunded",
  REFUNDED: "Refunded",
  VOIDED: "Voided",
  PARTIALLY_PAID: "Partly paid",
  OPEN: "Open",
  PARKED: "Parked",
};
export function OrderStatusBadge({ status }: { status: string }) {
  return <Badge tone={ORDER_TONE[status] ?? "muted"}>{ORDER_LABEL[status] ?? status}</Badge>;
}

export function Peso({ value }: { value: string | number | null | undefined }) {
  return <span className="tabular">{formatPeso(value)}</span>;
}

export function NoAccess({ what }: { what: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-8 text-center">
      <p className="font-heading text-xl font-semibold">No access</p>
      <p className="mt-1 text-muted-foreground">Your role can&apos;t view {what}. Ask the owner for access.</p>
    </div>
  );
}

const dtf = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const tf = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" });
export const fmtDateTime = (v: string | Date | null | undefined) => (v ? dtf.format(new Date(v)) : "—");
export const fmtTime = (v: string | Date | null | undefined) => (v ? tf.format(new Date(v)) : "—");
export const fmtMinutes = (m: number | null | undefined) => (m == null ? "—" : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`);

/** GET filter bar (plain form: works without client JS). */
export function FilterBar({ children }: { children: ReactNode }) {
  return <form className="mb-4 flex flex-wrap items-end gap-3">{children}</form>;
}

export function FilterField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-sm font-semibold">
      {label}
      {children}
    </label>
  );
}

export const inputCls = "h-11 rounded-lg border-2 border-input bg-card px-3 text-base font-normal text-card-foreground";
export const submitCls = "h-11 cursor-pointer rounded-lg bg-primary px-4 font-semibold text-primary-foreground hover:opacity-90";
