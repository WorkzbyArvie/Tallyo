import "server-only";
import type { ModuleKey as DbModuleKey, Prisma } from "@prisma/client";
import {
  MODULE_KEYS,
  resolvePresetModules,
  type ModuleKey,
  type Plan,
  type Preset,
} from "@/domain/modules/catalog";
import { SYSTEM_ROLES } from "@/domain/rbac/permissions";
import { logActivity } from "../audit";
import { prisma, TX_OPTS } from "../db";
import { env } from "../env";
import { AppError } from "../errors";
import { hashPin } from "../security/crypto";

/**
 * Preset → starter data. This is the ONLY place a business preset influences behaviour;
 * afterwards everything is driven by TenantModuleConfig + TenantSettings.
 */
interface PresetStarter {
  categories: string[];
  posLayout: Prisma.InputJsonValue;
}

const PRESET_STARTERS: Record<Preset, PresetStarter> = {
  CAFE_QSR: {
    categories: ["Coffee", "Non-Coffee", "Pastries", "Add-ons", "Ingredients"],
    posLayout: { defaultMode: "grid", tileSize: "lg", showModifiersOnTap: true, defaultOrderType: "TAKEOUT" },
  },
  FULL_SERVICE_RESTAURANT: {
    categories: ["Appetizers", "Mains", "Desserts", "Drinks", "Ingredients"],
    posLayout: { defaultMode: "grid", tileSize: "md", showModifiersOnTap: true, defaultOrderType: "DINE_IN", tableFirst: true },
  },
  RETAIL_CONVENIENCE: {
    categories: ["Beverages", "Snacks", "Household", "Personal Care"],
    posLayout: { defaultMode: "scan", tileSize: "sm", showModifiersOnTap: false, defaultOrderType: "RETAIL" },
  },
  GADGET_ELECTRONICS: {
    categories: ["Phones", "Accessories", "Audio", "Services"],
    posLayout: { defaultMode: "scan", tileSize: "md", showModifiersOnTap: false, defaultOrderType: "RETAIL", requireCustomerForSerial: true },
  },
  SERVICE_APPOINTMENT: {
    categories: ["Services", "Packages", "Retail Products"],
    posLayout: { defaultMode: "grid", tileSize: "lg", showModifiersOnTap: false, defaultOrderType: "SERVICE" },
  },
  CUSTOM_HYBRID: {
    categories: ["General"],
    posLayout: { defaultMode: "grid", tileSize: "md", showModifiersOnTap: true, defaultOrderType: "TAKEOUT" },
  },
};

const UNITS = [
  { code: "pc", name: "Piece", dimension: "count" },
  { code: "g", name: "Gram", dimension: "mass" },
  { code: "kg", name: "Kilogram", dimension: "mass" },
  { code: "ml", name: "Milliliter", dimension: "volume" },
  { code: "L", name: "Liter", dimension: "volume" },
] as const;
const CONVERSIONS = [
  { from: "kg", to: "g", factor: "1000" },
  { from: "L", to: "ml", factor: "1000" },
] as const;

export interface ProvisionInput {
  businessName: string;
  slug: string;
  preset: Preset;
  plan: Plan;
  tin?: string | null;
  vatRegistered?: boolean;
  owner: { authUserId: string; displayName: string; email: string; pin: string };
  branch: { name: string; code: string; address?: string | null };
}

export interface ProvisionResult {
  tenantId: string;
  branchId: string;
  ownerStaffId: string;
  enabledModules: ModuleKey[];
  skippedModules: { key: ModuleKey; requiredPlan: Plan | null }[];
}

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/;

export async function provisionTenant(input: ProvisionInput): Promise<ProvisionResult> {
  if (!SLUG_RE.test(input.slug)) throw new AppError("BAD_REQUEST", "slug must be 3–48 chars: a-z, 0-9, hyphen");
  if (!input.businessName.trim()) throw new AppError("BAD_REQUEST", "businessName is required");

  // scrypt is deliberately slow: do it before opening the transaction.
  const pinHash = await hashPin(input.owner.pin, env.pinPepper);
  const { enabled, skipped } = resolvePresetModules(input.preset, { plan: input.plan, addOns: new Set() });
  const starter = PRESET_STARTERS[input.preset];
  // Non-VAT-registered sellers must not charge VAT.
  const vatRegistered = input.vatRegistered ?? true;

  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.tenant.findUnique({ where: { slug: input.slug }, select: { id: true } });
    if (existing) throw new AppError("CONFLICT", "That business URL is taken");
    const linked = await tx.staff.findFirst({ where: { authUserId: input.owner.authUserId }, select: { id: true } });
    if (linked) throw new AppError("CONFLICT", "This account already owns or belongs to a business");

    const tenant = await tx.tenant.create({
      data: {
        name: input.businessName.trim(),
        slug: input.slug,
        preset: input.preset,
        tin: input.tin ?? null,
        vatRegistered,
        subscription: { create: { plan: input.plan, status: "TRIALING" } },
        settings: {
          create: {
            posLayout: starter.posLayout,
            vatRate: vatRegistered ? "0.1200" : "0.0000",
          },
        },
      },
    });

    const roles = await Promise.all(
      (Object.keys(SYSTEM_ROLES) as (keyof typeof SYSTEM_ROLES)[]).map((name) =>
        tx.role.create({ data: { tenantId: tenant.id, name, isSystem: true, permissions: [...SYSTEM_ROLES[name]] } }),
      ),
    );
    const ownerRole = roles.find((r) => r.name === "OWNER")!;

    const branch = await tx.branch.create({
      data: { tenantId: tenant.id, name: input.branch.name.trim(), code: input.branch.code.trim().toUpperCase(), address: input.branch.address ?? null },
    });

    const owner = await tx.staff.create({
      data: {
        tenantId: tenant.id,
        roleId: ownerRole.id,
        authUserId: input.owner.authUserId,
        employeeCode: "0001",
        displayName: input.owner.displayName.trim(),
        email: input.owner.email.trim().toLowerCase(),
        pinHash,
        branches: { create: { branchId: branch.id } },
      },
    });

    const units = new Map<string, string>();
    for (const u of UNITS) {
      const row = await tx.unitOfMeasure.create({ data: { tenantId: tenant.id, ...u } });
      units.set(u.code, row.id);
    }
    await tx.uomConversion.createMany({
      data: CONVERSIONS.map((c) => ({ fromUnitId: units.get(c.from)!, toUnitId: units.get(c.to)!, factor: c.factor })),
    });

    await tx.category.createMany({
      data: starter.categories.map((name, i) => ({ tenantId: tenant.id, name, sortOrder: i })),
    });

    const enabledSet = new Set(enabled);
    await tx.tenantModuleConfig.createMany({
      data: MODULE_KEYS.map((key) => ({
        tenantId: tenant.id,
        moduleKey: key as DbModuleKey,
        enabled: enabledSet.has(key),
        lastToggledAt: enabledSet.has(key) ? new Date() : null,
        lastToggledById: enabledSet.has(key) ? owner.id : null,
      })),
    });

    await logActivity(tx, {
      tenantId: tenant.id,
      branchId: branch.id,
      actorStaffId: owner.id,
      actionType: "SETTINGS_UPDATED",
      entityType: "Tenant",
      entityId: tenant.id,
      metadata: { event: "tenant_provisioned", preset: input.preset, plan: input.plan, enabledModules: enabled, skippedModules: skipped.map((s) => s.key) },
    });

    return { tenantId: tenant.id, branchId: branch.id, ownerStaffId: owner.id };
  }, TX_OPTS);

  return { ...result, enabledModules: enabled, skippedModules: skipped };
}
