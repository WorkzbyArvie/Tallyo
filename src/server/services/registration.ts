import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import type { Preset } from "@/domain/modules/catalog";
import { devAuthEnabled, startAdminSession, type OnboardingClaims } from "../admin";
import { prisma } from "../db";
import { env } from "../env";
import { AppError } from "../errors";
import { signToken, verifyToken } from "../security/crypto";
import { siteUrl, supabase } from "../supabase-auth";
import { provisionTenant } from "./onboarding";

/**
 * Self-service registration:
 *   1. signUp     -> Supabase creates an UNCONFIRMED user and emails a confirmation link.
 *   2. the link   -> /auth/confirm (token_hash) or /auth/callback (#access_token): the
 *                    server verifies it with Supabase and issues an onboarding cookie.
 *   3. onboard    -> creates the business (tenant, branch, owner staff with PIN, modules)
 *                    and starts the back-office session.
 * No business data is created before the email is verified.
 */

export const TRIAL_DAYS = 14;

/** Same rules as the sign-up checklist (components/auth/password-field.tsx). */
export function passwordProblem(password: string, email: string, name?: string): string | null {
  if (password.length < 10) return "Use at least 10 characters";
  if (password.length > 72) return "Use at most 72 characters";
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password)) return "Use both uppercase and lowercase letters";
  if (!/\d/.test(password)) return "Include at least one number";
  if (!/[^A-Za-z0-9]/.test(password)) return "Include at least one symbol (e.g. ! @ # $)";
  const lower = password.toLowerCase();
  const local = email.split("@")[0]?.toLowerCase() ?? "";
  if (local.length >= 3 && lower.includes(local)) return "Don't include your email name in the password";
  const n = name?.trim().toLowerCase() ?? "";
  if (n.length >= 3 && lower.includes(n)) return "Don't include your name in the password";
  return null;
}

export async function signUp(input: { email: string; password: string; businessName: string; ownerName: string; preset: Preset }, origin: string): Promise<{ devVerifyUrl?: string }> {
  const email = input.email.trim().toLowerCase();
  const problem = passwordProblem(input.password, email, input.ownerName);
  if (problem) throw new AppError("BAD_REQUEST", problem);
  const meta = { business_name: input.businessName.trim(), owner_name: input.ownerName.trim(), preset: input.preset };

  if (devAuthEnabled()) {
    // Local demo: no email service. The "email" link is returned to the page instead.
    if (await prisma.staff.findFirst({ where: { email: { equals: email, mode: "insensitive" }, authUserId: { not: null } } })) {
      throw new AppError("CONFLICT", "That email already has an account. Log in instead.");
    }
    const exp = Math.floor(Date.now() / 1000) + 24 * 3600;
    const token = signToken({ typ: "devverify", exp, uid: randomUUID(), email, ...meta } as never, env.sessionSecret);
    return { devVerifyUrl: `${origin}/auth/confirm?dev=${encodeURIComponent(token)}` };
  }

  await supabase.signUp({ email, password: input.password, meta }, `${siteUrl(origin)}/auth/callback`);
  return {};
}

export function readDevVerifyToken(token: string): { id: string; email: string; meta: Record<string, unknown> } {
  if (!devAuthEnabled()) throw new AppError("FORBIDDEN", "Not available");
  const c = verifyToken<{ typ: string; exp: number; uid: string; email: string; business_name: string; owner_name: string; preset: string }>(token, env.sessionSecret, "devverify");
  if (!c) throw new AppError("UNAUTHENTICATED", "This link is invalid or has expired");
  return { id: c.uid, email: c.email, meta: { business_name: c.business_name, owner_name: c.owner_name, preset: c.preset } };
}

function slugify(name: string): string {
  const base = name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "business";
  return `${base}-${randomBytes(3).toString("hex")}`;
}

export async function completeOnboarding(
  claims: OnboardingClaims,
  input: { businessName: string; ownerName: string; preset: Preset; pin: string; branchName: string; branchAddress?: string | null; tin?: string | null; vatRegistered: boolean },
): Promise<void> {
  // Idempotent: a double submit or a second tab just signs in.
  const existing = await prisma.staff.findFirst({ where: { authUserId: claims.uid }, select: { id: true } });
  if (!existing) {
    const r = await provisionTenant({
      businessName: input.businessName.trim(),
      slug: slugify(input.businessName),
      preset: input.preset,
      plan: "GROWTH",
      tin: input.tin?.trim() || null,
      vatRegistered: input.vatRegistered,
      owner: { authUserId: claims.uid, displayName: input.ownerName.trim(), email: claims.email, pin: input.pin },
      branch: { name: input.branchName.trim() || "Main Branch", code: "MAIN", address: input.branchAddress?.trim() || null },
    });
    await prisma.subscription.update({ where: { tenantId: r.tenantId }, data: { status: "TRIALING", currentPeriodEnd: new Date(Date.now() + TRIAL_DAYS * 86_400_000) } });
  }
  await startAdminSession(claims.uid);
}
