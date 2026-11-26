import { emailOnlySchema } from "@/server/api/admin-schemas";
import { clientIp, devAuthEnabled } from "@/server/admin";
import { parseBody, route } from "@/server/http";
import { siteUrl, supabase, throttle } from "@/server/supabase-auth";

export const runtime = "nodejs";

export const POST = route(async (req) => {
  const { email } = await parseBody(req, emailOnlySchema);
  throttle(`resend:${(await clientIp()) ?? "?"}`, 5, 15 * 60_000);
  throttle(`resend:${email}`, 3, 15 * 60_000);
  if (!devAuthEnabled()) await supabase.resendConfirmation(email, `${siteUrl(new URL(req.url).origin)}/auth/callback`);
  return { ok: true };
});
