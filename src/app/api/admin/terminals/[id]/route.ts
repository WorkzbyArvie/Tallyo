import { z } from "zod";
import { adminContext } from "@/server/admin";
import { route } from "@/server/http";
import { revokeTerminal } from "@/server/services/auth";

export const runtime = "nodejs";

export const DELETE = route(async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const ctx = await adminContext();
  await revokeTerminal(ctx, z.string().uuid().parse((await params).id));
  return { revoked: true };
});
