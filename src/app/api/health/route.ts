// Liveness probe. Readiness (DB ping) is added with the Prisma client in Phase 2.
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ status: "ok", time: new Date().toISOString() });
}
