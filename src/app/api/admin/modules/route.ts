import type { ModuleKey } from "@/domain/modules/catalog";
import { moduleToggleSchema } from "@/server/api/admin-schemas";
import { adminContext } from "@/server/admin";
import { parseBody, route } from "@/server/http";
import { setModuleEnabled } from "@/server/services/modules";

export const runtime = "nodejs";

export const POST = route(async (req) => {
  const ctx = await adminContext();
  const b = await parseBody(req, moduleToggleSchema);
  return { modules: await setModuleEnabled(ctx, { key: b.key as ModuleKey, enabled: b.enabled, ...(b.expectedVersion !== undefined ? { expectedVersion: b.expectedVersion } : {}) }) };
});
