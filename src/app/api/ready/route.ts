import { prisma } from "@/server/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Readiness: can we reach Postgres within 2s? Used by the load balancer / uptime checks. */
export async function GET() {
  const started = Date.now();
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2_000)),
    ]);
    return Response.json({ status: "ready", db: "ok", latencyMs: Date.now() - started });
  } catch {
    return Response.json({ status: "not_ready", db: "unreachable" }, { status: 503 });
  }
}
