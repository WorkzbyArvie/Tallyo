import { z } from "zod";
import { voidSchema } from "@/server/api/schemas";
import { parseBody, route, staffContext } from "@/server/http";
import { voidOrder } from "@/server/services/orders";

export const runtime = "nodejs";

export const POST = route(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const ctx = await staffContext();
  const body = await parseBody(req, voidSchema);
  return voidOrder(ctx, { orderId: z.string().uuid().parse((await params).id), reason: body.reason, override: body.override ?? null });
});
