import type { Preset } from "@/domain/modules/catalog";
import { signUpSchema } from "@/server/api/admin-schemas";
import { clientIp } from "@/server/admin";
import { parseBody, route } from "@/server/http";
import { signUp } from "@/server/services/registration";
import { throttle } from "@/server/supabase-auth";

export const runtime = "nodejs";

/** Always answers "check your inbox" for valid input (no account enumeration). */
export const POST = route(async (req) => {
  throttle(`signup:${(await clientIp()) ?? "?"}`, 5, 15 * 60_000);
  const b = await parseBody(req, signUpSchema);
  const res = await signUp({ email: b.email, password: b.password, businessName: b.businessName, ownerName: b.ownerName, preset: b.preset as Preset }, new URL(req.url).origin);
  return { ok: true, ...res };
});
