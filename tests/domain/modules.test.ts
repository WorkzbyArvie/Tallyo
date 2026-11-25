import { describe, expect, it } from "vitest";
import {
  MODULE_KEYS,
  MODULES,
  canDisable,
  canEnable,
  dependenciesOf,
  isEntitled,
  modulesLostOnPlanChange,
  resolvePresetModules,
  type ModuleKey,
} from "@/domain/modules/catalog";

const ent = (plan: "STARTER" | "GROWTH" | "PRO" | "ENTERPRISE", addOns: ModuleKey[] = []) => ({ plan, addOns: new Set(addOns) });
const set = (...k: ModuleKey[]) => new Set<ModuleKey>(k);

describe("module catalog integrity", () => {
  it("every dependency exists and there are no cycles", () => {
    for (const k of MODULE_KEYS) {
      for (const dep of MODULES[k].dependsOn) expect(MODULE_KEYS).toContain(dep);
      expect(dependenciesOf(k)).not.toContain(k);
    }
  });
  it("a module is never available on a plan where its dependency is unavailable", () => {
    for (const k of MODULE_KEYS) {
      for (const plan of ["STARTER", "GROWTH", "PRO", "ENTERPRISE"] as const) {
        if (MODULES[k].plans[plan] === "none") continue;
        for (const dep of MODULES[k].dependsOn) expect(MODULES[dep].plans[plan]).not.toBe("none");
      }
    }
  });
});

describe("entitlement", () => {
  it("add-on unlocks only where the plan offers it", () => {
    expect(isEntitled("RECIPES_BOM", ent("STARTER"))).toBe(false);
    expect(isEntitled("RECIPES_BOM", ent("STARTER", ["RECIPES_BOM"]))).toBe(true);
    expect(isEntitled("MULTI_BRANCH", ent("STARTER", ["MULTI_BRANCH"]))).toBe(false);
    expect(isEntitled("API_ACCESS", ent("ENTERPRISE"))).toBe(true);
  });
});

describe("toggle rules", () => {
  it("enable requires entitlement and dependencies", () => {
    expect(canEnable("RECIPES_BOM", set("POS_CORE"), ent("GROWTH"))).toEqual({ ok: false, reason: "MISSING_DEPENDENCIES", missing: ["INVENTORY"] });
    expect(canEnable("RECIPES_BOM", set("POS_CORE", "INVENTORY"), ent("GROWTH"))).toEqual({ ok: true });
    expect(canEnable("MULTI_BRANCH", set("POS_CORE"), ent("GROWTH"))).toMatchObject({ ok: false, reason: "NOT_ENTITLED", requiredPlan: "PRO", addonAvailable: false });
  });
  it("disable blocked by dependents, mandatory, and last payment method", () => {
    expect(canDisable("INVENTORY", set("POS_CORE", "INVENTORY", "RECIPES_BOM", "CASH_PAYMENTS"))).toEqual({ ok: false, reason: "HAS_DEPENDENTS", dependents: ["RECIPES_BOM"] });
    expect(canDisable("POS_CORE", set("POS_CORE"))).toEqual({ ok: false, reason: "MANDATORY" });
    expect(canDisable("CASH_PAYMENTS", set("POS_CORE", "CASH_PAYMENTS"))).toEqual({ ok: false, reason: "LAST_PAYMENT_METHOD" });
    expect(canDisable("CASH_PAYMENTS", set("POS_CORE", "CASH_PAYMENTS", "MANUAL_DIGITAL_PAYMENTS"))).toEqual({ ok: true });
  });
});

describe("presets", () => {
  it("café on STARTER skips paid modules and anything depending on them", () => {
    const r = resolvePresetModules("CAFE_QSR", ent("STARTER"));
    expect(r.enabled).toContain("INVENTORY");
    expect(r.enabled).not.toContain("RECIPES_BOM");
    expect(r.skipped.map((s) => s.key)).toEqual(expect.arrayContaining(["RECIPES_BOM", "KITCHEN_DISPLAY", "ONLINE_GATEWAY_PAYMENTS", "ATTENDANCE"]));
  });
  it("every preset yields POS_CORE and at least one payment method on every plan", () => {
    for (const preset of ["CAFE_QSR", "FULL_SERVICE_RESTAURANT", "RETAIL_CONVENIENCE", "GADGET_ELECTRONICS", "SERVICE_APPOINTMENT", "CUSTOM_HYBRID"] as const) {
      for (const plan of ["STARTER", "GROWTH", "PRO", "ENTERPRISE"] as const) {
        const { enabled } = resolvePresetModules(preset, ent(plan));
        expect(enabled).toContain("POS_CORE");
        expect(enabled.some((k) => MODULES[k].isPayment)).toBe(true);
        for (const k of enabled) for (const dep of MODULES[k].dependsOn) expect(enabled).toContain(dep);
      }
    }
  });
  it("downgrade cascades to dependents", () => {
    const lost = modulesLostOnPlanChange(set("POS_CORE", "INVENTORY", "MULTI_BRANCH", "STOCK_TRANSFERS", "RECIPES_BOM"), ent("STARTER"));
    expect(lost).toEqual(["RECIPES_BOM", "MULTI_BRANCH", "STOCK_TRANSFERS"]);
  });
});
