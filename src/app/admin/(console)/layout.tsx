import type { Metadata } from "next";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AdminNav, SignOutButton } from "@/components/admin/client";
import { hasPermission, type Permission } from "@/domain/rbac/permissions";
import { optionalAdminContext } from "@/server/admin";
import { prisma } from "@/server/db";
import { enabledModules } from "@/server/services/modules";

export const metadata: Metadata = { title: "Back office · Tallyo" };
export const dynamic = "force-dynamic";

const NAV: { href: string; perm: Permission; module?: string }[] = [
  { href: "/admin", perm: "reports.view" },
  { href: "/admin/orders", perm: "reports.view" },
  { href: "/admin/products", perm: "catalog.manage" },
  { href: "/admin/inventory", perm: "stock.view", module: "INVENTORY" },
  { href: "/admin/readings", perm: "reports.view" },
  { href: "/admin/staff", perm: "staff.manage" },
  { href: "/admin/attendance", perm: "attendance.manage", module: "ATTENDANCE" },
  { href: "/admin/activity", perm: "audit.view" },
  { href: "/admin/terminals", perm: "settings.manage" },
  { href: "/admin/modules", perm: "modules.manage" },
  { href: "/admin/settings", perm: "settings.manage" },
];

export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const ctx = await optionalAdminContext();
  if (!ctx) redirect("/admin/login");
  const [tenant, me, modules] = await Promise.all([
    prisma.tenant.findUniqueOrThrow({ where: { id: ctx.tenantId }, select: { name: true } }),
    prisma.staff.findUniqueOrThrow({ where: { id: ctx.staffId }, select: { displayName: true, role: { select: { name: true } } } }),
    enabledModules(prisma, ctx.tenantId),
  ]);
  const allowed = NAV.filter((n) => hasPermission(ctx.permissions, n.perm) && (!n.module || modules.has(n.module as never))).map((n) => n.href);

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <aside className="flex flex-col gap-3 border-b border-border bg-card p-3 lg:sticky lg:top-0 lg:h-dvh lg:w-64 lg:shrink-0 lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="min-w-0">
            <p className="truncate font-heading text-lg font-semibold">{tenant.name}</p>
            <p className="truncate text-sm text-muted-foreground">
              {me.displayName} · {me.role.name}
            </p>
          </div>
        </div>
        <AdminNav allowed={allowed} />
        <div className="mt-auto hidden flex-col gap-1 lg:flex">
          <a href="/pos" className="flex h-11 items-center rounded-lg px-3 text-sm font-semibold hover:bg-muted">
            Open the register →
          </a>
          <SignOutButton />
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
        {children}
        <div className="mt-10 flex justify-end lg:hidden">
          <SignOutButton />
        </div>
      </main>
    </div>
  );
}
