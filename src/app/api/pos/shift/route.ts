import { closeShiftSchema, cashMovementSchema, openShiftSchema } from "@/server/api/schemas";
import { AppError } from "@/server/errors";
import { parseBody, route, staffContext } from "@/server/http";
import { closeShift, currentShift, generateXReading, generateZReading, openShift, recordCashMovement } from "@/server/services/shifts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = route(async () => ({ shift: await currentShift(await staffContext()) }));

/** POST /api/pos/shift?action=open|close|cash|x-reading|z-reading */
export const POST = route(async (req) => {
  const ctx = await staffContext();
  const action = new URL(req.url).searchParams.get("action");
  switch (action) {
    case "open":
      return openShift(ctx, await parseBody(req, openShiftSchema));
    case "close": {
      const b = await parseBody(req, closeShiftSchema);
      return closeShift(ctx, { shiftId: b.shiftId, countedCash: b.countedCash, countedBreakdown: b.countedBreakdown ?? null, override: b.override ?? null });
    }
    case "cash": {
      const b = await parseBody(req, cashMovementSchema);
      return recordCashMovement(ctx, { ...b, note: b.note ?? null, override: b.override ?? null });
    }
    case "x-reading":
      return generateXReading(ctx);
    case "z-reading":
      return generateZReading(ctx);
    default:
      throw new AppError("BAD_REQUEST", "Unknown shift action");
  }
});
