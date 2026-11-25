import "server-only";
import type { ModuleKey as DbModuleKey } from "@prisma/client";
import {
  MODULE_KEYS,
  MODULES,
  canDisable,
  canEnable,
  isEntitled,
  modulesLostOnPlanChange,
  type Entitlement,
  type ModuleKey,
  type Plan,
} from "@/domain/modules/catalog";
import { hasPermission } from "@/domain/rbac/permissions";
import { auditFrom, logActivity } from "../audit";
import type { ActorContext } from "../context";
import { prisma, TX_OPTS, type Db, type Tx } from "../db";
import { AppError } from "../errors";

export async function loadEntitlement(db: Db, tenantId: string, now = new Date()): Promise<Entitlement> {
  const sub = await db.subscription.findUnique({ where: { tenantId } });
  if (!sub) throw new AppError("NOT_FOUND", "Subscription not found");
  if (sub.status === "CANCELLED") throw new AppError("NOT_ENTITLED", "Subscription cancelled");
  const addOns = await db.tenantModuleAddOn.findMany({
    where: { tenantId, validFrom: { lte: now }, OR: [{ validTo: null }, { validTo: { gt: now } }] },
    select: { moduleKey: true },
  });
  return { plan: sub.plan, addOns: new Set(addOns.map((a) => a.moduleKey as ModuleKey)) };
}

export async function enabledModules(db: Db, tenantId: string): Promise<Set<ModuleKey>> {
  const rows = await db.tenantModuleConfig.findMany({ where: { tenantId, enabled: true }, select: { moduleKey: true } });
  return new Set(rows.map((r) => r.moduleKey as ModuleKey));
}

export async function isModuleEnabled(db: Db, tenantId: string, key: ModuleKey): Promise<boolean> {
  const row = await db.tenantModuleConfig.findUnique({
    where: { tenantId_moduleKey: { tenantId, moduleKey: key as DbModuleKey } },
    select: { enabled: true },
  });
  return row?.enabled === true;
}

/** Execution-hook guard: new operations of a disabled module are refused (history stays readable). */
export async function requireModule(db: Db, tenantId: string, key: ModuleKey): Promise<void> {
  if (!(await isModuleEnabled(db, tenantId, key))) {
    throw new AppError("MODULE_DISABLED", `${MODULES[key].label} is turned off`, { module: key });
  }
}

export interface ModuleStateDto {
  key: ModuleKey;
  label: string;
  enabled: boolean;
  entitled: boolean;
  dependsOn: readonly ModuleKey[];
  version: number;
  lastToggledAt: string | null;
}

export async function listModuleStates(tenantId: string): Promise<ModuleStateDto[]> {
  const [rows, ent] = await Promise.all([
    prisma.tenantModuleConfig.findMany({ where: { tenantId } }),
    loadEntitlement(prisma, tenantId),
  ]);
  const byKey = new Map(rows.map((r) => [r.moduleKey as ModuleKey, r]));
  return MODULE_KEYS.map((key) => {
    const r = byKey.get(key);
    return {
      key,
      label: MODULES[key].label,
      enabled: r?.enabled ?? false,
      entitled: isEntitled(key, ent),
      dependsOn: MODULES[key].dependsOn,
      version: r?.version ?? 0,
      lastToggledAt: r?.lastToggledAt?.toISOString() ?? null,
    };
  });
}

/** Lock every module row of the tenant so dependency checks see a consistent snapshot. */
async function lockModuleRows(tx: Tx, tenantId: string) {
  return tx.$queryRaw<{ moduleKey: ModuleKey; enabled: boolean; version: number }[]>`
    SELECT "moduleKey"::text AS "moduleKey", "enabled", "version"
    FROM "TenantModuleConfig" WHERE "tenantId" = ${tenantId}::uuid
    ORDER BY "moduleKey" FOR UPDATE`;
}

/**
 * Owner self-service toggle (Settings → Modules). Non-destructive: only flips `enabled`.
 * `expectedVersion` gives optimistic concurrency for two admins editing at once.
 */
export async function setModuleEnabled(
  ctx: ActorContext,
  input: { key: ModuleKey; enabled: boolean; expectedVersion?: number },
): Promise<ModuleStateDto[]> {
  if (!hasPermission(ctx.permissions, "modules.manage")) throw new AppError("FORBIDDEN", "Not allowed to manage modules");
  if (!MODULE_KEYS.includes(input.key)) throw new AppError("BAD_REQUEST", "Unknown module");

  await prisma.$transaction(async (tx) => {
    const rows = await lockModuleRows(tx, ctx.tenantId);
    const current = rows.find((r) => r.moduleKey === input.key);
    if (!current) throw new AppError("NOT_FOUND", "Module row missing; re-run provisioning");
    if (input.expectedVersion !== undefined && current.version !== input.expectedVersion) {
      throw new AppError("CONFLICT", "Module settings changed since you loaded them; refresh");
    }
    if (current.enabled === input.enabled) return; // idempotent no-op

    const enabled = new Set(rows.filter((r) => r.enabled).map((r) => r.moduleKey));
    const decision = input.enabled
      ? canEnable(input.key, enabled, await loadEntitlement(tx, ctx.tenantId))
      : canDisable(input.key, enabled);
    if (!decision.ok) {
      const { ok: _ok, ...details } = decision;
      throw new AppError(decision.reason === "NOT_ENTITLED" ? "NOT_ENTITLED" : "CONFLICT", `Cannot ${input.enabled ? "enable" : "disable"} ${input.key}: ${decision.reason}`, details);
    }

    await tx.tenantModuleConfig.update({
      where: { tenantId_moduleKey: { tenantId: ctx.tenantId, moduleKey: input.key as DbModuleKey } },
      data: { enabled: input.enabled, version: { increment: 1 }, lastToggledAt: new Date(), lastToggledById: ctx.staffId },
    });
    await logActivity(tx, {
      ...auditFrom(ctx),
      actionType: input.enabled ? "MODULE_ENABLED" : "MODULE_DISABLED",
      entityType: "TenantModuleConfig",
      entityId: input.key,
      metadata: { module: input.key },
    });
  }, TX_OPTS);

  return listModuleStates(ctx.tenantId);
}

/**
 * Apply a plan change (billing webhook / admin). Downgrades disable modules that are no
 * longer entitled — non-destructively — and log each with reason plan_change.
 */
export async function applyPlanChange(tenantId: string, plan: Plan): Promise<ModuleKey[]> {
  return prisma.$transaction(async (tx) => {
    await tx.subscription.update({ where: { tenantId }, data: { plan } });
    const rows = await lockModuleRows(tx, tenantId);
    const enabled = new Set(rows.filter((r) => r.enabled).map((r) => r.moduleKey));
    const lost = modulesLostOnPlanChange(enabled, await loadEntitlement(tx, tenantId));
    for (const key of lost) {
      await tx.tenantModuleConfig.update({
        where: { tenantId_moduleKey: { tenantId, moduleKey: key as DbModuleKey } },
        data: { enabled: false, version: { increment: 1 }, lastToggledAt: new Date(), lastToggledById: null },
      });
      await logActivity(tx, {
        tenantId,
        actionType: "MODULE_DISABLED",
        entityType: "TenantModuleConfig",
        entityId: key,
        metadata: { module: key, reason: "plan_change", plan },
      });
    }
    return lost;
  }, TX_OPTS);
}
