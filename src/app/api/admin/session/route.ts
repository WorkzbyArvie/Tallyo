import { adminLoginSchema } from "@/server/api/admin-schemas";
import { adminLogin, adminLogout } from "@/server/admin";
import { parseBody, route } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = route(async (req) => {
  const { email, password } = await parseBody(req, adminLoginSchema);
  const ctx = await adminLogin(email, password);
  return { staffId: ctx.staffId };
});

export const DELETE = route(async () => {
  await adminLogout();
  return { signedOut: true };
});
