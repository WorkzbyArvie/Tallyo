import { createOrderSchema } from "@/server/api/schemas";
import { parseBody, route, staffContext } from "@/server/http";
import { createOrder, listParkedOrders } from "@/server/services/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = route(async () => ({ orders: await listParkedOrders(await staffContext()) }));

export const POST = route(async (req) => {
  const ctx = await staffContext();
  const body = await parseBody(req, createOrderSchema);
  return createOrder(ctx, body);
});
