import "server-only";
import { Prisma, PrismaClient } from "@prisma/client";

/**
 * Single PrismaClient per process (survives Next.js dev HMR).
 * DATABASE_URL must point at the Supavisor transaction pooler with
 * `?pgbouncer=true&connection_limit=1` (see docs/DevOps & Supabase.md).
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma: PrismaClient =
  globalForPrisma.prisma ??
  new PrismaClient({ log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"] });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

export type Tx = Prisma.TransactionClient;
export type Db = PrismaClient | Tx;

/** Default options for money-moving transactions. */
export const TX_OPTS = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  maxWait: 5_000,
  timeout: 15_000,
} as const;
