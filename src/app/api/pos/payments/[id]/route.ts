import { z } from "zod";
import { route, staffContext } from "@/server/http";
import { gatewayFor } from "@/server/payments/credentials";
import { cancelGatewayPayment, refreshGatewayPayment } from "@/server/services/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type P = { params: Promise<{ id: string }> };

/** Poll a gateway payment (asks PayMongo if still pending; webhook is the primary signal). */
export const GET = route(async (_req: Request, { params }: P) => ({
  payment: await refreshGatewayPayment(await staffContext(), z.string().uuid().parse((await params).id), { gatewayFor }),
}));

/** Cashier abandons the QR. */
export const DELETE = route(async (_req: Request, { params }: P) => ({
  payment: await cancelGatewayPayment(await staffContext(), z.string().uuid().parse((await params).id)),
}));
