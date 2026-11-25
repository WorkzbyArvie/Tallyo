import { pairSchema } from "@/server/api/schemas";
import { authenticateTerminal } from "@/server/services/auth";
import { clearStaffCookie, parseBody, route, setDeviceCookie } from "@/server/http";

export const runtime = "nodejs";

/** Store a device token (issued by the owner when pairing) as an httpOnly cookie. */
export const POST = route(async (req) => {
  const { deviceToken } = await parseBody(req, pairSchema);
  const ctx = await authenticateTerminal(deviceToken); // validates before we store it
  await setDeviceCookie(deviceToken);
  await clearStaffCookie();
  return { ok: true, terminalId: ctx.terminalId };
});
