import { settingsSchema } from "@/server/api/admin-schemas";
import { adminContext } from "@/server/admin";
import { parseBody, route } from "@/server/http";
import { updateSettings } from "@/server/services/backoffice";

export const runtime = "nodejs";

export const PUT = route(async (req) => {
  const ctx = await adminContext();
  const body = await parseBody(req, settingsSchema);
  await updateSettings(ctx, Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)));
  return { saved: true };
});
