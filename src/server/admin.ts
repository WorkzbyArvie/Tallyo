import "server-only";
import { cookies, headers } from "next/headers";
import type { BackOfficeContext } from "./context";
import { prisma } from "./db";
import { env } from "./env";
import { AppError } from "./errors";
import { auditFrom, logActivity } from "./audit";
import { resolveBackOfficeContext } from "./services/auth";
import { signToken, verifyPin, verifyToken } from "./security/crypto";
import { supabase } from "./supabase-auth";

/**
 * Back-office (owner/manager) sign-in.
 *
 * Production: email + password are exchanged with Supabase Auth on the server
 * (password grant). Only the verified auth user id is kept, inside our own HMAC-signed,
 * httpOnly cookie. Supabase tokens never reach the browser.
 *
 * A verified user without a business yet gets a short-lived "onboarding" cookie and is
 * sent to /onboarding to create one.
 *
 * Local demo (POS_DEV_PGLITE, never in production): there is no Supabase, so the
 * staff member's PIN stands in for the password.
 */
export const ADMIN_COOKIE = "pos_admin";
export const ONBOARD_COOKIE = "pos_onboard";
const TTL_SECONDS = 8 * 60 * 60;
const ONBOARD_TTL_SECONDS = 60 * 60;
const secure = process.env.NODE_ENV === "production";

export function devAuthEnabled(): boolean {
  return !!process.env.POS_DEV_PGLITE && process.env.NODE_ENV !== "production";
}

export async function clientIp(): Promise<string | null> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}

async function devLogin(email: string, pin: string): Promise<string> {
  const staff = await prisma.staff.findFirst({
    where: { email: { equals: email, mode: "insensitive" }, status: "ACTIVE", authUserId: { not: null } },
    select: { authUserId: true, pinHash: true },
  });
  if (!staff?.pinHash || !(await verifyPin(pin, staff.pinHash, env.pinPepper))) throw new AppError("UNAUTHENTICATED", "Wrong email or password");
  return staff.authUserId!;
}

export interface OnboardingClaims {
  typ: string;
  exp: number;
  uid: string;
  email: string;
  businessName?: string;
  ownerName?: string;
  preset?: string;
}

/** Start a back-office session for a verified auth user, or route them to onboarding. */
export async function completeSignIn(user: { id: string; email: string; meta?: Record<string, unknown> }): Promise<{ next: "/admin" | "/onboarding" }> {
  const linked = await prisma.staff.findFirst({ where: { authUserId: user.id }, select: { id: true } });
  const jar = await cookies();
  if (!linked) {
    const exp = Math.floor(Date.now() / 1000) + ONBOARD_TTL_SECONDS;
    const str = (k: string) => (typeof user.meta?.[k] === "string" ? (user.meta[k] as string).slice(0, 80) : undefined);
    const claims: OnboardingClaims = { typ: "onboard", exp, uid: user.id, email: user.email, businessName: str("business_name"), ownerName: str("owner_name"), preset: str("preset") };
    jar.set(ONBOARD_COOKIE, signToken(claims as never, env.sessionSecret), { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: ONBOARD_TTL_SECONDS });
    return { next: "/onboarding" };
  }
  const ctx = await resolveBackOfficeContext(user.id, await clientIp());
  await startAdminSession(user.id);
  await logActivity(prisma, { ...auditFrom(ctx), actionType: "AUTH_PIN_LOGIN", entityType: "Staff", entityId: ctx.staffId, metadata: { channel: "back-office" } });
  return { next: "/admin" };
}

export async function startAdminSession(authUserId: string): Promise<void> {
  const exp = Math.floor(Date.now() / 1000) + TTL_SECONDS;
  const jar = await cookies();
  // lax (not strict) so the session survives arriving from the confirmation email link.
  jar.set(ADMIN_COOKIE, signToken({ typ: "admin", exp, uid: authUserId }, env.sessionSecret), { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: TTL_SECONDS });
  jar.delete(ONBOARD_COOKIE);
}

export async function onboardingClaims(): Promise<OnboardingClaims | null> {
  const token = (await cookies()).get(ONBOARD_COOKIE)?.value;
  return token ? (verifyToken(token, env.sessionSecret, "onboard") as unknown as OnboardingClaims | null) : null;
}

export async function adminLogin(email: string, password: string): Promise<{ next: "/admin" | "/onboarding" }> {
  if (devAuthEnabled()) {
    const uid = await devLogin(email, password);
    return completeSignIn({ id: uid, email });
  }
  const user = await supabase.passwordLogin(email, password);
  return completeSignIn(user);
}

export async function adminLogout(): Promise<void> {
  const jar = await cookies();
  jar.delete(ADMIN_COOKIE);
  jar.delete(ONBOARD_COOKIE);
}

/** Re-resolved on every request: suspending a user or changing their role applies at once. */
export async function adminContext(): Promise<BackOfficeContext> {
  const token = (await cookies()).get(ADMIN_COOKIE)?.value;
  const claims = token ? verifyToken<{ typ: string; exp: number; uid: string }>(token, env.sessionSecret, "admin") : null;
  if (!claims) throw new AppError("UNAUTHENTICATED", "Sign in to the back office");
  return resolveBackOfficeContext(claims.uid, await clientIp());
}

/** For server components: null instead of throwing. */
export async function optionalAdminContext(): Promise<BackOfficeContext | null> {
  try {
    return await adminContext();
  } catch (e) {
    if (e instanceof AppError) return null;
    throw e;
  }
}

/**
 * Page loader: resolves the admin session (layout already redirected if missing) and runs
 * the query. A permission failure becomes `{ forbidden: true }` so the page can say so.
 */
export async function loadPage<T>(fn: (ctx: BackOfficeContext) => Promise<T>): Promise<{ ctx: BackOfficeContext; data: T; forbidden: false } | { ctx: BackOfficeContext; data: null; forbidden: true }> {
  const ctx = await adminContext();
  try {
    return { ctx, data: await fn(ctx), forbidden: false };
  } catch (e) {
    if (e instanceof AppError && (e.code === "FORBIDDEN" || e.code === "MODULE_DISABLED")) return { ctx, data: null, forbidden: true };
    throw e;
  }
}
