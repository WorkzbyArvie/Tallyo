import "server-only";
import { Prisma, PrismaClient } from "@prisma/client";

/**
 * Single PrismaClient per process (survives Next.js dev HMR).
 * DATABASE_URL must point at the Supavisor transaction pooler with
 * `?pgbouncer=true&connection_limit=1` (see docs/DevOps & Supabase.md).
 *
 * Local demo mode: when POS_DEV_PGLITE=<dir> (never in production), Prisma talks to an
 * embedded file-backed Postgres created by `pnpm dev:seed` — no Supabase needed.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function createClient(): PrismaClient {
  const devDir = process.env.POS_DEV_PGLITE;
  if (devDir && process.env.NODE_ENV !== "production") {
    // Dev-only dependencies, loaded lazily so production never needs them.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PGlite } = require("@electric-sql/pglite") as typeof import("@electric-sql/pglite");
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PrismaPGlite } = require("pglite-prisma-adapter") as typeof import("pglite-prisma-adapter");
    return new PrismaClient({ adapter: new PrismaPGlite(new PGlite(devDir)) as never });
  }
  return new PrismaClient({ log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"] });
}

export const prisma: PrismaClient = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

export type Tx = Prisma.TransactionClient;
export type Db = PrismaClient | Tx;

/** Default options for money-moving transactions. */
export const TX_OPTS = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  maxWait: 5_000,
  timeout: 15_000,
} as const;
