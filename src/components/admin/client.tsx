"use client";

import { Activity, BarChart3, Boxes, Clock, LayoutDashboard, LogOut, MonitorSmartphone, Package, Puzzle, Receipt, Settings, Users } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { api, ApiError } from "@/components/pos/api";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Icons live here: components cannot be passed from the server layout to a client component. */
const NAV = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin/orders", label: "Orders", icon: Receipt },
  { href: "/admin/products", label: "Products", icon: Package },
  { href: "/admin/inventory", label: "Inventory", icon: Boxes },
  { href: "/admin/readings", label: "Shifts & readings", icon: BarChart3 },
  { href: "/admin/staff", label: "Staff", icon: Users },
  { href: "/admin/attendance", label: "Attendance", icon: Clock },
  { href: "/admin/activity", label: "Activity log", icon: Activity },
  { href: "/admin/terminals", label: "Terminals", icon: MonitorSmartphone },
  { href: "/admin/modules", label: "Modules", icon: Puzzle },
  { href: "/admin/settings", label: "Settings", icon: Settings },
] as const;

export function AdminNav({ allowed }: { allowed: string[] }) {
  const path = usePathname();
  const items = NAV.filter((n) => allowed.includes(n.href));
  return (
    <nav aria-label="Back office" className="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
      {items.map((i) => {
        const active = i.href === "/admin" ? path === "/admin" : path.startsWith(i.href);
        return (
          <Link
            key={i.href}
            href={i.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex h-11 shrink-0 items-center gap-3 rounded-lg px-3 text-sm font-semibold transition-colors duration-150",
              active ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted",
            )}
          >
            <i.icon className="size-5 shrink-0" aria-hidden />
            {i.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function SignOutButton() {
  const router = useRouter();
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={async () => {
        await api("/api/admin/session", { method: "DELETE" }).catch(() => undefined);
        router.replace("/admin/login");
      }}
    >
      <LogOut aria-hidden /> Sign out
    </Button>
  );
}

/**
 * Wraps a mutation: busy flag, readable error, and a server-component refresh on success.
 * Returns the result, or null when it failed (the error is in `error`).
 */
export function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const call = async <T,>(fn: () => Promise<T>, opts: { refresh?: boolean } = {}): Promise<T | null> => {
    setBusy(true);
    setError(null);
    try {
      const res = await fn();
      if (opts.refresh !== false) router.refresh();
      return res;
    } catch (e) {
      if (e instanceof ApiError && e.code === "UNAUTHENTICATED") {
        router.replace("/admin/login");
        return null;
      }
      setError(e instanceof ApiError ? e.message : "Something went wrong");
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, call };
}

export function ErrorText({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="text-sm font-semibold text-destructive">
      {error}
    </p>
  ) : null;
}

export function Toggle({ checked, onChange, label, disabled, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; description?: string }) {
  return (
    <label className={cn("flex cursor-pointer items-start justify-between gap-4 py-2", disabled && "cursor-not-allowed opacity-60")}>
      <span className="min-w-0">
        <span className="block font-semibold">{label}</span>
        {description ? <span className="block text-sm text-muted-foreground">{description}</span> : null}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full p-1 transition-colors duration-200 ease-out disabled:cursor-not-allowed",
          checked ? "bg-charge" : "bg-input",
        )}
      >
        {/* Knob is laid out from the left padding edge and slides exactly track - knob - padding (20px). */}
        <span
          aria-hidden
          className={cn(
            "block size-5 rounded-full shadow-sm transition-transform duration-200 ease-out",
            checked ? "translate-x-5 bg-charge-foreground" : "translate-x-0 bg-white",
          )}
        />
      </button>
    </label>
  );
}

export const selectCls = "h-12 rounded-lg border-2 border-input bg-card px-3 text-base text-card-foreground";
