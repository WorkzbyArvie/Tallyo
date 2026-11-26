import { NextResponse } from "next/server";
import { completeSignIn } from "@/server/admin";
import { AppError } from "@/server/errors";
import { readDevVerifyToken } from "@/server/services/registration";
import { siteUrl, supabase } from "@/server/supabase-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES = ["signup", "email", "recovery", "invite", "email_change"] as const;

/**
 * Email link target for the token_hash template (docs/Deploy.md):
 *   /auth/confirm?token_hash=...&type=signup    -> verify -> /onboarding or /admin
 *   /auth/confirm?token_hash=...&type=recovery  -> verify -> /auth/callback#...type=recovery (new password form)
 * Local demo: /auth/confirm?dev=<signed token>.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const base = siteUrl(url.origin);
  const fail = (why: string) => NextResponse.redirect(`${base}/admin/login?notice=${encodeURIComponent(why)}`, 303);
  try {
    const dev = url.searchParams.get("dev");
    if (dev) {
      const { next } = await completeSignIn(readDevVerifyToken(dev));
      return NextResponse.redirect(`${base}${next}`, 303);
    }
    const tokenHash = url.searchParams.get("token_hash");
    const type = url.searchParams.get("type") as (typeof TYPES)[number] | null;
    if (!tokenHash || !type || !TYPES.includes(type)) return fail("That link is incomplete. Request a new one.");
    const { accessToken, user } = await supabase.verifyTokenHash(tokenHash, type);
    if (type === "recovery") {
      // Fragment: never sent to servers or logged; the page reads it once and clears it.
      return NextResponse.redirect(`${base}/auth/callback#access_token=${encodeURIComponent(accessToken)}&type=recovery`, 303);
    }
    const { next } = await completeSignIn(user);
    return NextResponse.redirect(`${base}${next}`, 303);
  } catch (e) {
    return fail(e instanceof AppError ? e.message : "That link is invalid or has expired.");
  }
}
