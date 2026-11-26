import "server-only";
import { AppError } from "./errors";

/**
 * Thin server-side client for Supabase Auth (GoTrue REST). Only the public anon key is
 * used; email confirmation, password policy, token expiry and per-IP throttling are
 * enforced by Supabase. Tokens are handled on the server and never stored in the browser.
 */

export interface AuthUser {
  id: string;
  email: string;
  meta: Record<string, unknown>;
  confirmed: boolean;
}

function config() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon || url.includes("<") || anon.includes("<")) throw new AppError("INVALID_STATE", "Sign-up is not configured on this server (Supabase Auth keys missing)");
  return { url: url.replace(/\/$/, ""), anon };
}

/**
 * Public base URL for links in emails. Never derived from the request Host header in
 * production (host-header injection would let an attacker redirect confirmation links).
 */
export function siteUrl(fallbackOrigin?: string): string {
  const fixed = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "");
  if (fixed && !fixed.includes("<")) return fixed;
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  if (process.env.NODE_ENV !== "production" && fallbackOrigin) return fallbackOrigin;
  throw new AppError("INVALID_STATE", "NEXT_PUBLIC_SITE_URL is not set");
}

interface GoTrueError {
  error_code?: string;
  code?: string | number;
  msg?: string;
  message?: string;
  error_description?: string;
}

async function call<T>(path: string, init: { method?: string; body?: unknown; bearer?: string }): Promise<{ status: number; json: T & GoTrueError }> {
  const { url, anon } = config();
  let res: Response;
  try {
    res = await fetch(`${url}/auth/v1${path}`, {
      method: init.method ?? "POST",
      headers: { apikey: anon, "Content-Type": "application/json", ...(init.bearer ? { Authorization: `Bearer ${init.bearer}` } : {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
  } catch {
    throw new AppError("OFFLINE_UNAVAILABLE", "Could not reach the sign-in service. Try again.");
  }
  const json = ((await res.json().catch(() => ({}))) ?? {}) as T & GoTrueError;
  if (res.status === 429) throw new AppError("LOCKED", "Too many attempts. Please wait a few minutes and try again.");
  return { status: res.status, json };
}

const errCode = (j: GoTrueError) => String(j.error_code ?? j.code ?? "");
const errMsg = (j: GoTrueError) => j.msg ?? j.message ?? j.error_description ?? "";

function toUser(u: { id: string; email?: string; user_metadata?: Record<string, unknown>; email_confirmed_at?: string | null; confirmed_at?: string | null }): AuthUser {
  return { id: u.id, email: u.email ?? "", meta: u.user_metadata ?? {}, confirmed: !!(u.email_confirmed_at ?? u.confirmed_at) };
}

export const supabase = {
  async passwordLogin(email: string, password: string): Promise<AuthUser> {
    const { status, json } = await call<{ user?: Parameters<typeof toUser>[0] }>("/token?grant_type=password", { body: { email, password } });
    if (status >= 200 && status < 300 && json.user) return toUser(json.user);
    if (errCode(json) === "email_not_confirmed" || /not confirmed/i.test(errMsg(json))) {
      throw new AppError("FORBIDDEN", "Please confirm your email first. Check your inbox for the link.", { emailNotConfirmed: true });
    }
    if (status === 400 || status === 401) throw new AppError("UNAUTHENTICATED", "Wrong email or password");
    throw new AppError("OFFLINE_UNAVAILABLE", "Sign-in service error. Try again.");
  },

  /**
   * Create the account. Supabase sends the confirmation email. When the email already
   * exists Supabase returns a fake success (no identities), so callers can always show
   * the same "check your inbox" screen: no account enumeration.
   */
  async signUp(input: { email: string; password: string; meta: Record<string, string> }, redirectTo: string): Promise<void> {
    const { status, json } = await call(`/signup?redirect_to=${encodeURIComponent(redirectTo)}`, { body: { email: input.email, password: input.password, data: input.meta } });
    if (status >= 200 && status < 300) return;
    const code = errCode(json);
    if (code === "weak_password" || /password/i.test(errMsg(json))) throw new AppError("BAD_REQUEST", errMsg(json) || "Choose a stronger password");
    if (code === "user_already_exists" || code === "email_exists") return; // same screen as success
    if (code === "email_address_invalid" || code === "validation_failed") throw new AppError("BAD_REQUEST", "Enter a valid email address");
    if (code === "signup_disabled") throw new AppError("FORBIDDEN", "New sign-ups are closed at the moment");
    throw new AppError("OFFLINE_UNAVAILABLE", "Could not create the account. Try again.");
  },

  async resendConfirmation(email: string, redirectTo: string): Promise<void> {
    await call(`/resend?redirect_to=${encodeURIComponent(redirectTo)}`, { body: { type: "signup", email } });
  },

  async sendPasswordReset(email: string, redirectTo: string): Promise<void> {
    await call(`/recover?redirect_to=${encodeURIComponent(redirectTo)}`, { body: { email } });
  },

  /** token_hash flow (recommended email template): exchange the one-time hash for a session. */
  async verifyTokenHash(tokenHash: string, type: "signup" | "email" | "recovery" | "invite" | "email_change"): Promise<{ accessToken: string; user: AuthUser }> {
    const { status, json } = await call<{ access_token?: string; user?: Parameters<typeof toUser>[0] }>("/verify", { body: { type, token_hash: tokenHash } });
    if (status >= 200 && status < 300 && json.access_token && json.user) return { accessToken: json.access_token, user: toUser(json.user) };
    throw new AppError("UNAUTHENTICATED", "This link is invalid or has expired. Request a new one.");
  },

  async getUser(accessToken: string): Promise<AuthUser> {
    const { status, json } = await call<Parameters<typeof toUser>[0]>("/user", { method: "GET", bearer: accessToken });
    if (status >= 200 && status < 300 && json.id) return toUser(json);
    throw new AppError("UNAUTHENTICATED", "This link is invalid or has expired. Request a new one.");
  },

  async updatePassword(accessToken: string, password: string): Promise<void> {
    const { status, json } = await call("/user", { method: "PUT", bearer: accessToken, body: { password } });
    if (status >= 200 && status < 300) return;
    if (errCode(json) === "same_password") throw new AppError("BAD_REQUEST", "Choose a password you have not used before");
    if (errCode(json) === "weak_password") throw new AppError("BAD_REQUEST", errMsg(json) || "Choose a stronger password");
    throw new AppError("UNAUTHENTICATED", "This reset link has expired. Request a new one.");
  },
};

// ---------------------------------------------------------------------------
// Best-effort per-IP throttle for auth endpoints (Supabase also rate-limits).
// In-memory: per serverless instance. Use a shared store (e.g. Upstash) at scale.
// ---------------------------------------------------------------------------
const hits = new Map<string, number[]>();
export function throttle(key: string, max: number, windowMs: number): void {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= max) throw new AppError("LOCKED", "Too many attempts. Please wait a few minutes and try again.");
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) hits.clear();
}
