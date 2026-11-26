import { NoAccess, PageHeader } from "@/components/admin/ui";
import { MODULES, cheapestPlanFor, type ModuleKey } from "@/domain/modules/catalog";
import { loadPage } from "@/server/admin";
import { prisma } from "@/server/db";
import { requirePermission } from "@/server/services/auth";
import { listModuleStates } from "@/server/services/modules";
import { ModuleSwitchboard } from "./switchboard";

export default async function ModulesPage() {
  const res = await loadPage(async (ctx) => {
    requirePermission(ctx, "modules.manage");
    const [modules, sub] = await Promise.all([listModuleStates(ctx.tenantId), prisma.subscription.findUnique({ where: { tenantId: ctx.tenantId }, select: { plan: true } })]);
    return {
      plan: sub?.plan ?? "STARTER",
      modules: modules.map((m) => ({
        ...m,
        description: (MODULES[m.key as ModuleKey] as { description?: string }).description ?? null,
        requiredPlan: m.entitled ? null : cheapestPlanFor(m.key as ModuleKey),
        dependsOnLabels: m.dependsOn.filter((d) => d !== "POS_CORE").map((d) => MODULES[d].label),
      })),
    };
  });
  if (res.forbidden) return <NoAccess what="modules" />;

  return (
    <>
      <PageHeader
        title="Modules"
        description={`Turn features on or off for your business. Turning a module off hides it everywhere but keeps all its data, so turning it back on restores everything. Your plan: ${res.data.plan}.`}
      />
      <ModuleSwitchboard modules={res.data.modules} />
    </>
  );
}
