import { z } from "zod";
import { paymentSchema } from "@/server/api/schemas";
import { parseBody, route, staffContext } from "@/server/http";
import { gatewayFor } from "@/server/payments/credentials";
import { addCashPayment, addManualPayment, createGatewayPayment } from "@/server/services/orders";

export const runtime = "nodejs";

export const POST = route(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const ctx = await staffContext();
  const orderId = z.string().uuid().parse((await params).id);
  const body = await parseBody(req, paymentSchema);
  switch (body.method) {
    case "CASH":
      return addCashPayment(ctx, { orderId, idempotencyKey: body.idempotencyKey, tendered: body.tendered, ...(body.offline ? { offline: true } : {}) });
    case "MANUAL_DIGITAL":
      return addManualPayment(ctx, { orderId, idempotencyKey: body.idempotencyKey, amount: body.amount, channel: body.channel, referenceNumber: body.referenceNumber, ...(body.offline ? { offline: true } : {}) });
    case "GATEWAY":
      return { payment: await createGatewayPayment(ctx, { orderId, idempotencyKey: body.idempotencyKey, amount: body.amount, method: body.gatewayMethod }, { gatewayFor }) };
  }
});
