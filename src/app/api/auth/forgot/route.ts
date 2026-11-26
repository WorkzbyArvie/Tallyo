import { emailOnlySchema } from "@/server/api/admin-schemas";
import { clientIp, devAuthEnabled } from "@/server/admin";
import { AppError } from "@/server/errors";
import { parseBody, route } from "@/server/http";
import { siteUrl, supabase, throttle } from "@/server/supabase-auth";

export const runtime = "nodejs";

/** Same answer whether or not the email exists. */
export const POST = route(async (req) => {
  const { email } = await parseBody(req, emailOnlySchema);
  throttle(`forgot:${(await clientIp()) ?? "?"}`, 5, 15 * 60_000);
  throttle(`forgot:${email}`, 3, 15 * 60_000);
  if (devAuthEnabled()) throw new AppError("BAD_REQUEST", "Local demo: there is no email service. Sign in with your PIN as the password.");
  await supabase.sendPasswordReset(email, `${siteUrl(new URL(req.url).origin)}/auth/callback`);
  return { ok: true };
});
