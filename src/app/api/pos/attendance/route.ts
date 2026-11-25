import { attendanceSchema } from "@/server/api/schemas";
import { parseBody, route, terminalContext } from "@/server/http";
import { clockIn, clockOut, toggleBreak } from "@/server/services/attendance";

export const runtime = "nodejs";

/** Punches work from the lock screen: PIN-verified per punch, no staff session needed. */
export const POST = route(async (req) => {
  const ctx = await terminalContext();
  const b = await parseBody(req, attendanceSchema);
  const input = {
    staffId: b.staffId,
    pin: b.pin,
    idempotencyKey: b.idempotencyKey,
    at: b.at ?? null,
    offline: b.offline === true,
    latitude: b.latitude ?? null,
    longitude: b.longitude ?? null,
  };
  const rec =
    b.action === "CLOCK_IN"
      ? await clockIn(ctx, input)
      : b.action === "CLOCK_OUT"
        ? await clockOut(ctx, input)
        : await toggleBreak(ctx, { ...input, action: b.action === "BREAK_START" ? "START" : "END" });
  return { attendance: { id: rec.id, status: rec.status, clockInAt: rec.clockInAt, clockOutAt: rec.clockOutAt, workedMinutes: rec.workedMinutes ?? null } };
});
