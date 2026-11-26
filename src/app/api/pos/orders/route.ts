import { createOrderSchema } from "@/server/api/schemas";
import { parseBody, route, staffContext } from "@/server/http";
import { createOrder, listOrderHistory, listParkedOrders } from "@/server/services/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/pos/orders            -> open/parked orders
 *  GET /api/pos/orders?view=history&q= -> finished orders (reprint / refund) */
export const GET = route(async (req) => {
  const ctx = await staffContext();
  const url = new URL(req.url);
  if (url.searchParams.get("view") === "history") return { orders: await listOrderHistory(ctx, url.searchParams.get("q")?.slice(0, 40)) };
  return { orders: await listParkedOrders(ctx) };
});

export const POST = route(async (req) => {
  const ctx = await staffContext();
  const body = await parseBody(req, createOrderSchema);
  return createOrder(ctx, body);
});
