import { readFileSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "../support/testdb";

// next/headers is request-scoped; give the services an in-memory cookie jar.
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { value: jar.get(k)! } : undefined),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers(),
}));

let prisma: PrismaClient;
let R: typeof import("@/server/services/registration");
let A: typeof import("@/server/admin");

beforeAll(async () => {
  ({ prisma } = await createTestDb());
  R = await import("@/server/services/registration");
  A = await import("@/server/admin");
}, 60_000);
afterAll(async () => prisma?.$disconnect());

describe("deployment", () => {
  it("ships rls.sql as a migration, byte-for-byte", () => {
    expect(readFileSync("prisma/migrations/00000000000001_rls_and_integrity/migration.sql", "utf8")).toBe(readFileSync("prisma/sql/rls.sql", "utf8"));
  });
});

describe("registration", () => {
  it("enforces the password policy", () => {
    expect(R.passwordProblem("Sh0rt!", "a@b.co")).toMatch(/10 characters/);
    expect(R.passwordProblem("alllowercase1!", "a@b.co")).toMatch(/uppercase/);
    expect(R.passwordProblem("NoNumbersHere!", "a@b.co")).toMatch(/number/);
    expect(R.passwordProblem("NoSymbols2026", "a@b.co")).toMatch(/symbol/);
    expect(R.passwordProblem("Juandelacruz-2026", "juandelacruz@x.ph")).toMatch(/email/);
    expect(R.passwordProblem("Arvie-Kape-2026", "owner@kape.ph", "Arvie")).toMatch(/name/);
    expect(R.passwordProblem("Kape&Pandesal-2026", "owner@kape.ph", "Liza")).toBeNull();
  });

  it("verified user without a business is routed to onboarding, then gets a full business", async () => {
    const user = { id: "00000000-0000-4000-8000-00000000c0de", email: "new@shop.ph", meta: { business_name: "Sari Store", owner_name: "Liza", preset: "RETAIL_CONVENIENCE" } };
    expect(await A.completeSignIn(user)).toEqual({ next: "/onboarding" });
    const claims = await A.onboardingClaims();
    expect(claims).toMatchObject({ uid: user.id, email: "new@shop.ph", businessName: "Sari Store", preset: "RETAIL_CONVENIENCE" });

    const input = { businessName: "Sari Store", ownerName: "Liza", preset: "RETAIL_CONVENIENCE" as const, pin: "4321", branchName: "Main", vatRegistered: false };
    await R.completeOnboarding(claims!, input);
    await R.completeOnboarding(claims!, input); // double submit: no second business

    const staff = await prisma.staff.findMany({ where: { authUserId: user.id }, include: { tenant: { include: { subscription: true } }, role: true } });
    expect(staff).toHaveLength(1);
    expect(staff[0]!.role.name).toBe("OWNER");
    expect(staff[0]!.tenant.vatRegistered).toBe(false);
    expect(staff[0]!.tenant.subscription).toMatchObject({ plan: "GROWTH", status: "TRIALING" });
    expect(jar.has(A.ADMIN_COOKIE)).toBe(true);
    expect(jar.has(A.ONBOARD_COOKIE)).toBe(false);

    // Next sign-in goes straight to the back office.
    expect(await A.completeSignIn(user)).toEqual({ next: "/admin" });
  });

  it("rejects a forged onboarding cookie", async () => {
    jar.set(A.ONBOARD_COOKIE, "eyJ0eXAiOiJvbmJvYXJkIn0.forged");
    expect(await A.onboardingClaims()).toBeNull();
  });
});
