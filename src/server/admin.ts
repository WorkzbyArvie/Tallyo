import "server-only";
import { cookies, headers } from "next/headers";
import type { BackOfficeContext } from "./context";
import { prisma } from "./db";
import { env } from "./env";
import { AppError } from "./errors";
import { auditFrom, logActivity } from "./audit";
import { resolveBackOfficeContext } from "./services/auth";
import { signToken, verifyPin, verifyToken } from "./security/crypto";

/**
 * Back-office (owner/manager) sign-in.
 *
 * Production: email + password are exchanged with Supabase Auth on the server
 * (password grant). Only the verified auth user id is kept, inside our own HMAC-signed,
 * httpOnly cookie. Supabase tokens never reach the browser.
 *
 * Local demo (POS_DEV_PGLITE, never in production): there is no Supabase, so the
 * staff member's PIN stands in for the password.
 */
export const ADMIN_COOKIE = "pos_admin";
const TTL_SECONDS = 8 * 60 * 60;

export function devAuthEnabled(): boolean {
  return !!process.env.POS_DEV_PGLITE && process.env.NODE_ENV !== "production";
}

async function clientIp(): Promise<string | null> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}

async function supabasePasswordLogin(email: string, password: string): Promise<string> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) throw new AppError("INVALID_STATE", "Supabase Auth is not configured");
  let res: Response;
  try {
    res = await fetch(`${url.replace(/\/$/, "")}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: anon, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
  } catch {
    throw new AppError("OFFLINE_UNAVAILABLE", "Could not reach the sign-in service");
  }
  if (res.status === 400 || res.status === 401) throw new AppError("UNAUTHENTICATED", "Wrong email or password");
  if (res.status === 429) throw new AppError("LOCKED", "Too many attempts. Try again in a few minutes.");
  if (!res.ok) throw new AppError("OFFLINE_UNAVAILABLE", "Sign-in service error");
  const json = (await res.json()) as { user?: { id?: string } };
  if (!json.user?.id) throw new AppError("UNAUTHENTICATED", "Wrong email or password");
  return json.user.id;
}

async function devLogin(email: string, pin: string): Promise<string> {
  const staff = await prisma.staff.findFirst({
    where: { email: { equals: email, mode: "insensitive" }, status: "ACTIVE", authUserId: { not: null } },
    select: { authUserId: true, pinHash: true },
  });
  if (!staff?.pinHash || !(await verifyPin(pin, staff.pinHash, env.pinPepper))) throw new AppError("UNAUTHENTICATED", "Wrong email or password");
  return staff.authUserId!;
}

export async function adminLogin(email: string, password: string): Promise<BackOfficeContext> {
  const authUserId = devAuthEnabled() ? await devLogin(email, password) : await supabasePasswordLogin(email, password);
  const ctx = await resolveBackOfficeContext(authUserId, await clientIp());
  const exp = Math.floor(Date.now() / 1000) + TTL_SECONDS;
  const token = signToken({ typ: "admin", exp, uid: authUserId }, env.sessionSecret);
  (await cookies()).set(ADMIN_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: TTL_SECONDS });
  await logActivity(prisma, { ...auditFrom(ctx), actionType: "AUTH_PIN_LOGIN", entityType: "Staff", entityId: ctx.staffId, metadata: { channel: "back-office" } });
  return ctx;
}

export async function adminLogout(): Promise<void> {
  (await cookies()).delete(ADMIN_COOKIE);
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
