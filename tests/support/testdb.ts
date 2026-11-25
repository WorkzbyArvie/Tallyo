import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PrismaClient } from "@prisma/client";
import { PrismaPGlite } from "pglite-prisma-adapter";

/**
 * Real Postgres (PGlite/WASM) with the actual migration + rls.sql applied, and a Prisma
 * client bound to it. Services pick it up via globalThis.prisma (see src/server/db.ts).
 *
 * Limitation: PGlite is a single connection, so transactions run one at a time. These
 * tests prove the logic, ledger, trigger and idempotency behaviour — not lock contention
 * between parallel sessions (that requires a real server; see docs Phase Log).
 */
export async function createTestDb(): Promise<{ pg: PGlite; prisma: PrismaClient }> {
  // Always use throwaway test secrets — never whatever a developer's .env contains.
  process.env.PIN_PEPPER = randomBytes(32).toString("base64");
  process.env.SESSION_SECRET = randomBytes(32).toString("base64");
  process.env.KEK_CURRENT_VERSION = "1";
  process.env.KEK_V1 = randomBytes(32).toString("base64");

  const pg = new PGlite();
  await pg.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  `);
  const migration = readFileSync("prisma/migrations/00000000000000_init/migration.sql", "utf8").replace(/CREATE EXTENSION[^;]*;/g, "");
  await pg.exec(migration);
  // Supabase's default privileges (rls.sql then narrows them).
  await pg.exec(`GRANT USAGE ON SCHEMA public, auth TO authenticated, anon;
                 GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated, anon;
                 GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated, anon;`);
  await pg.exec(readFileSync("prisma/sql/rls.sql", "utf8"));

  // Adapter is typed against driver-adapter-utils 6.10; runtime-compatible with 6.19 (test-only cast).
  const prisma = new PrismaClient({ adapter: new PrismaPGlite(pg) as never });
  (globalThis as unknown as { prisma?: PrismaClient }).prisma = prisma;
  return { pg, prisma };
}
