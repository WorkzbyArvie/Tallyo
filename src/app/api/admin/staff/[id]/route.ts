import { z } from "zod";
import { updateStaffSchema } from "@/server/api/admin-schemas";
import { adminContext } from "@/server/admin";
import { parseBody, route } from "@/server/http";
import { updateStaff } from "@/server/services/backoffice";

export const runtime = "nodejs";

export const PATCH = route(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const ctx = await adminContext();
  const body = await parseBody(req, updateStaffSchema);
  await updateStaff(ctx, z.string().uuid().parse((await params).id), Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)));
  return { updated: true };
});
