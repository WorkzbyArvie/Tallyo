import { pairTerminalSchema } from "@/server/api/admin-schemas";
import { adminContext } from "@/server/admin";
import { parseBody, route } from "@/server/http";
import { pairTerminal } from "@/server/services/auth";

export const runtime = "nodejs";

/** Create a terminal and return its device token ONCE (only a hash is stored). */
export const POST = route(async (req) => {
  const ctx = await adminContext();
  return pairTerminal(ctx, await parseBody(req, pairTerminalSchema));
});
