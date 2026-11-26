import { createStaffSchema } from "@/server/api/admin-schemas";
import { adminContext } from "@/server/admin";
import { parseBody, route } from "@/server/http";
import { createStaff } from "@/server/services/backoffice";

export const runtime = "nodejs";

export const POST = route(async (req) => {
  const ctx = await adminContext();
  return createStaff(ctx, await parseBody(req, createStaffSchema));
});
