import { adminLoginSchema } from "@/server/api/admin-schemas";
import { adminLogin, adminLogout, clientIp } from "@/server/admin";
import { throttle } from "@/server/supabase-auth";
import { parseBody, route } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = route(async (req) => {
  const { email, password } = await parseBody(req, adminLoginSchema);
  throttle(`login:${(await clientIp()) ?? "?"}`, 20, 15 * 60_000);
  return adminLogin(email, password);
});

export const DELETE = route(async () => {
  await adminLogout();
  return { signedOut: true };
});
