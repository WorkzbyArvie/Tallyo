import { z } from "zod";
import { refundSchema } from "@/server/api/schemas";
import { parseBody, route, staffContext } from "@/server/http";
import { gatewayFor } from "@/server/payments/credentials";
import { refundOrder } from "@/server/services/orders";

export const runtime = "nodejs";

export const POST = route(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const ctx = await staffContext();
  const body = await parseBody(req, refundSchema);
  return refundOrder(ctx, { orderId: z.string().uuid().parse((await params).id), ...body, override: body.override ?? null }, { gatewayFor });
});
