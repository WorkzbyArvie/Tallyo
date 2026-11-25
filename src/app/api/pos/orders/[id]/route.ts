import { z } from "zod";
import { updateOrderSchema } from "@/server/api/schemas";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { parseBody, route, staffContext } from "@/server/http";
import { orderDto, updateOrderCart } from "@/server/services/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type P = { params: Promise<{ id: string }> };
const id = z.string().uuid();

export const GET = route(async (_req: Request, { params }: P) => {
  const ctx = await staffContext();
  const orderId = id.parse((await params).id);
  const owned = await prisma.order.findFirst({ where: { id: orderId, tenantId: ctx.tenantId, branchId: ctx.branchId }, select: { id: true } });
  if (!owned) throw new AppError("NOT_FOUND", "Order not found");
  return orderDto(prisma, orderId);
});

export const PUT = route(async (req: Request, { params }: P) => {
  const ctx = await staffContext();
  const body = await parseBody(req, updateOrderSchema);
  return updateOrderCart(ctx, { orderId: id.parse((await params).id), ...body });
});
