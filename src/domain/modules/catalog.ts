/**
 * Module catalog — DATA, not branching. Mirrors docs/Modules & Plans.md.
 * Changing what a plan includes = edit this table (no workflow code changes).
 */
export const MODULE_KEYS = [
  "POS_CORE",
  "CASH_PAYMENTS",
  "MANUAL_DIGITAL_PAYMENTS",
  "ONLINE_GATEWAY_PAYMENTS",
  "INVENTORY",
  "RECIPES_BOM",
  "MODIFIERS",
  "BARCODE_SCAN",
  "TABLE_MANAGEMENT",
  "KITCHEN_DISPLAY",
  "APPOINTMENTS",
  "SERIAL_TRACKING",
  "CUSTOMERS",
  "ATTENDANCE",
  "SHIFT_MANAGEMENT",
  "MULTI_BRANCH",
  "STOCK_TRANSFERS",
  "OFFLINE_MODE",
  "API_ACCESS",
] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

export const PLANS = ["STARTER", "GROWTH", "PRO", "ENTERPRISE"] as const;
export type Plan = (typeof PLANS)[number];

export const PRESETS = [
  "CAFE_QSR",
  "FULL_SERVICE_RESTAURANT",
  "RETAIL_CONVENIENCE",
  "GADGET_ELECTRONICS",
  "SERVICE_APPOINTMENT",
  "CUSTOM_HYBRID",
] as const;
export type Preset = (typeof PRESETS)[number];

type Availability = "included" | "addon" | "none";

interface ModuleDef {
  label: string;
  dependsOn: readonly ModuleKey[];
  /** Availability per plan. */
  plans: Record<Plan, Availability>;
  isPayment?: true;
  mandatory?: true;
}

const ALL: Record<Plan, Availability> = { STARTER: "included", GROWTH: "included", PRO: "included", ENTERPRISE: "included" };
const GROWTH_UP: Record<Plan, Availability> = { STARTER: "addon", GROWTH: "included", PRO: "included", ENTERPRISE: "included" };
const PRO_UP_ADDON_GROWTH: Record<Plan, Availability> = { STARTER: "none", GROWTH: "addon", PRO: "included", ENTERPRISE: "included" };
const PRO_UP: Record<Plan, Availability> = { STARTER: "none", GROWTH: "none", PRO: "included", ENTERPRISE: "included" };
const ENTERPRISE_ONLY: Record<Plan, Availability> = { STARTER: "none", GROWTH: "none", PRO: "none", ENTERPRISE: "included" };

export const MODULES: Record<ModuleKey, ModuleDef> = {
  POS_CORE: { label: "Point of Sale", dependsOn: [], plans: ALL, mandatory: true },
  CASH_PAYMENTS: { label: "Cash payments", dependsOn: ["POS_CORE"], plans: ALL, isPayment: true },
  MANUAL_DIGITAL_PAYMENTS: { label: "Manual digital / bank transfer", dependsOn: ["POS_CORE"], plans: ALL, isPayment: true },
  ONLINE_GATEWAY_PAYMENTS: { label: "Online payments (QR Ph, e-wallets, cards)", dependsOn: ["POS_CORE"], plans: GROWTH_UP, isPayment: true },
  INVENTORY: { label: "Inventory", dependsOn: ["POS_CORE"], plans: ALL },
  RECIPES_BOM: { label: "Recipes / bill of materials", dependsOn: ["POS_CORE", "INVENTORY"], plans: GROWTH_UP },
  MODIFIERS: { label: "Modifiers & add-ons", dependsOn: ["POS_CORE"], plans: ALL },
  BARCODE_SCAN: { label: "Barcode scanning", dependsOn: ["POS_CORE"], plans: ALL },
  TABLE_MANAGEMENT: { label: "Table management", dependsOn: ["POS_CORE"], plans: GROWTH_UP },
  KITCHEN_DISPLAY: { label: "Kitchen display / tickets", dependsOn: ["POS_CORE"], plans: PRO_UP_ADDON_GROWTH },
  APPOINTMENTS: { label: "Appointments", dependsOn: ["POS_CORE"], plans: PRO_UP_ADDON_GROWTH },
  SERIAL_TRACKING: { label: "Serial / IMEI tracking", dependsOn: ["POS_CORE", "INVENTORY"], plans: GROWTH_UP },
  CUSTOMERS: { label: "Customers", dependsOn: ["POS_CORE"], plans: ALL },
  ATTENDANCE: { label: "Staff attendance", dependsOn: ["POS_CORE"], plans: GROWTH_UP },
  SHIFT_MANAGEMENT: { label: "Shifts & cash drawer", dependsOn: ["POS_CORE"], plans: ALL },
  MULTI_BRANCH: { label: "Multiple branches", dependsOn: ["POS_CORE"], plans: PRO_UP },
  STOCK_TRANSFERS: { label: "Stock transfers", dependsOn: ["POS_CORE", "INVENTORY", "MULTI_BRANCH"], plans: PRO_UP },
  OFFLINE_MODE: { label: "Offline mode", dependsOn: ["POS_CORE"], plans: ALL },
  API_ACCESS: { label: "API access", dependsOn: ["POS_CORE"], plans: ENTERPRISE_ONLY },
};

const BASE: readonly ModuleKey[] = ["POS_CORE", "CASH_PAYMENTS", "SHIFT_MANAGEMENT"];

export const PRESET_DEFAULTS: Record<Preset, readonly ModuleKey[]> = {
  CAFE_QSR: [...BASE, "MODIFIERS", "INVENTORY", "RECIPES_BOM", "KITCHEN_DISPLAY", "ONLINE_GATEWAY_PAYMENTS", "ATTENDANCE", "OFFLINE_MODE"],
  FULL_SERVICE_RESTAURANT: [...BASE, "MODIFIERS", "INVENTORY", "RECIPES_BOM", "KITCHEN_DISPLAY", "ONLINE_GATEWAY_PAYMENTS", "ATTENDANCE", "OFFLINE_MODE", "TABLE_MANAGEMENT"],
  RETAIL_CONVENIENCE: [...BASE, "BARCODE_SCAN", "INVENTORY", "CUSTOMERS", "OFFLINE_MODE"],
  GADGET_ELECTRONICS: [...BASE, "BARCODE_SCAN", "INVENTORY", "SERIAL_TRACKING", "CUSTOMERS", "MANUAL_DIGITAL_PAYMENTS"],
  SERVICE_APPOINTMENT: [...BASE, "APPOINTMENTS", "CUSTOMERS", "MANUAL_DIGITAL_PAYMENTS"],
  CUSTOM_HYBRID: [...BASE],
};

// ---------------------------------------------------------------------------
// Pure decision functions (unit-tested; services call these inside a transaction)
// ---------------------------------------------------------------------------

export interface Entitlement {
  plan: Plan;
  /** Active add-ons (validTo null or in the future). */
  addOns: ReadonlySet<ModuleKey>;
}

export function isEntitled(key: ModuleKey, e: Entitlement): boolean {
  const a = MODULES[key].plans[e.plan];
  return a === "included" || (a === "addon" && e.addOns.has(key));
}

/** Modules the given module directly or transitively depends on. */
export function dependenciesOf(key: ModuleKey): ModuleKey[] {
  const out = new Set<ModuleKey>();
  const walk = (k: ModuleKey) => {
    for (const dep of MODULES[k].dependsOn) {
      if (!out.has(dep)) {
        out.add(dep);
        walk(dep);
      }
    }
  };
  walk(key);
  return [...out];
}

export type ToggleDecision =
  | { ok: true }
  | { ok: false; reason: "NOT_ENTITLED"; requiredPlan: Plan | null; addonAvailable: boolean }
  | { ok: false; reason: "MISSING_DEPENDENCIES"; missing: ModuleKey[] }
  | { ok: false; reason: "HAS_DEPENDENTS"; dependents: ModuleKey[] }
  | { ok: false; reason: "MANDATORY" }
  | { ok: false; reason: "LAST_PAYMENT_METHOD" };

export function cheapestPlanFor(key: ModuleKey): Plan | null {
  return PLANS.find((p) => MODULES[key].plans[p] === "included") ?? null;
}

export function canEnable(key: ModuleKey, enabled: ReadonlySet<ModuleKey>, e: Entitlement): ToggleDecision {
  if (!isEntitled(key, e)) {
    return {
      ok: false,
      reason: "NOT_ENTITLED",
      requiredPlan: cheapestPlanFor(key),
      addonAvailable: MODULES[key].plans[e.plan] === "addon",
    };
  }
  const missing = MODULES[key].dependsOn.filter((d) => !enabled.has(d));
  return missing.length ? { ok: false, reason: "MISSING_DEPENDENCIES", missing } : { ok: true };
}

export function canDisable(key: ModuleKey, enabled: ReadonlySet<ModuleKey>): ToggleDecision {
  if (MODULES[key].mandatory) return { ok: false, reason: "MANDATORY" };
  const dependents = MODULE_KEYS.filter((k) => enabled.has(k) && MODULES[k].dependsOn.includes(key));
  if (dependents.length) return { ok: false, reason: "HAS_DEPENDENTS", dependents };
  if (MODULES[key].isPayment) {
    const otherPayments = MODULE_KEYS.filter((k) => k !== key && MODULES[k].isPayment && enabled.has(k));
    if (otherPayments.length === 0) return { ok: false, reason: "LAST_PAYMENT_METHOD" };
  }
  return { ok: true };
}

/**
 * Initial module set for a preset under a plan: preset defaults that are entitled
 * and whose dependencies are also present. Returns skipped ones for the onboarding summary.
 */
export function resolvePresetModules(preset: Preset, e: Entitlement): { enabled: ModuleKey[]; skipped: { key: ModuleKey; requiredPlan: Plan | null }[] } {
  const wanted = PRESET_DEFAULTS[preset];
  const entitled = new Set(wanted.filter((k) => isEntitled(k, e)));
  // Drop anything whose dependency chain is not fully present (iterate to fixpoint).
  let changed = true;
  while (changed) {
    changed = false;
    for (const k of [...entitled]) {
      if (MODULES[k].dependsOn.some((d) => !entitled.has(d))) {
        entitled.delete(k);
        changed = true;
      }
    }
  }
  const enabled = MODULE_KEYS.filter((k) => entitled.has(k));
  const skipped = wanted.filter((k) => !entitled.has(k)).map((key) => ({ key, requiredPlan: cheapestPlanFor(key) }));
  return { enabled, skipped };
}

/** On downgrade: enabled modules that are no longer entitled (disable these non-destructively). */
export function modulesLostOnPlanChange(enabled: ReadonlySet<ModuleKey>, e: Entitlement): ModuleKey[] {
  const lost = new Set(MODULE_KEYS.filter((k) => enabled.has(k) && !isEntitled(k, e)));
  // Cascade: anything depending on a lost module is lost too.
  let changed = true;
  while (changed) {
    changed = false;
    for (const k of MODULE_KEYS) {
      if (enabled.has(k) && !lost.has(k) && MODULES[k].dependsOn.some((d) => lost.has(d))) {
        lost.add(k);
        changed = true;
      }
    }
  }
  return MODULE_KEYS.filter((k) => lost.has(k));
}
