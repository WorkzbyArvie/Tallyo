import { z } from "zod";
import { parkSchema } from "@/server/api/schemas";
import { parseBody, route, staffContext } from "@/server/http";
import { setParked } from "@/server/services/orders";

export const runtime = "nodejs";

export const POST = route(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const ctx = await staffContext();
  const { parked } = await parseBody(req, parkSchema);
  return setParked(ctx, { orderId: z.string().uuid().parse((await params).id), parked });
});
