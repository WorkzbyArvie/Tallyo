import "server-only";
import { Prisma } from "@prisma/client";
import { AppError } from "./errors";
import { prisma, TX_OPTS, type Tx } from "./db";
import { sha256Hex } from "./security/crypto";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function assertUuid(value: string, label = "idempotencyKey"): void {
  if (!UUID_RE.test(value)) throw new AppError("BAD_REQUEST", `${label} must be a UUID`);
}

/** Deterministic JSON (sorted keys) so logically equal requests hash equally. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(",")}}`;
}

/** Make results JSON-safe (Decimal -> string, BigInt -> string, Date -> ISO). */
export function toJsonSafe<T>(value: T): unknown {
  return JSON.parse(
    JSON.stringify(value, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)),
  );
}

/** Type-level mirror of toJsonSafe: Decimal, Date and bigint become strings. */
export type JsonSafe<T> = T extends Prisma.Decimal | Date | bigint
  ? string
  : T extends (infer U)[]
    ? JsonSafe<U>[]
    : T extends object
      ? { [K in keyof T]: JsonSafe<T[K]> }
      : T;

/** Typed toJsonSafe, for read models handed to pages and clients. */
export function serialize<T>(value: T): JsonSafe<T> {
  return toJsonSafe(value) as JsonSafe<T>;
}

/**
 * Exactly-once wrapper for client mutations (offline replay, retries, double taps).
 *
 * Runs `fn` and the IdempotencyRecord write in ONE transaction:
 *  - first request: inserts IN_PROGRESS, runs fn, stores response, commits.
 *  - concurrent duplicate: blocks on the unique (tenantId,key) insert until the first commits,
 *    then sees COMPLETED and returns the stored response.
 *  - replay with a different payload: 409 IDEMPOTENCY_MISMATCH.
 *  - fn throws: everything rolls back (including the record) so a retry may proceed.
 */
export async function withIdempotency<T>(
  args: { tenantId: string; key: string; scope: string; request: unknown },
  fn: (tx: Tx) => Promise<T>,
): Promise<{ replayed: boolean; result: unknown }> {
  assertUuid(args.key);
  const requestHash = sha256Hex(`${args.scope}:${stableStringify(args.request)}`);

  return prisma.$transaction(async (tx) => {
    const inserted = await tx.$executeRaw`
      INSERT INTO "IdempotencyRecord" ("id","tenantId","key","scope","requestHash","status","createdAt","expiresAt")
      VALUES (gen_random_uuid(), ${args.tenantId}::uuid, ${args.key}::uuid, ${args.scope}, ${requestHash},
              'IN_PROGRESS', now(), now() + interval '30 days')
      ON CONFLICT ("tenantId","key") DO NOTHING`;

    if (inserted === 0) {
      const rows = await tx.$queryRaw<{ scope: string; requestHash: string; status: string; response: unknown }[]>`
        SELECT "scope","requestHash","status"::text AS status,"response"
        FROM "IdempotencyRecord" WHERE "tenantId" = ${args.tenantId}::uuid AND "key" = ${args.key}::uuid
        FOR UPDATE`;
      const rec = rows[0];
      if (!rec) throw new AppError("CONFLICT", "Idempotency record vanished; retry");
      if (rec.scope !== args.scope || rec.requestHash !== requestHash) {
        throw new AppError("IDEMPOTENCY_MISMATCH", "idempotencyKey was already used for a different request");
      }
      if (rec.status === "COMPLETED") return { replayed: true, result: rec.response };
      // IN_PROGRESS can only be seen here if the original tx is still running in another
      // session AFTER we acquired the lock — impossible, since its insert holds the key.
      throw new AppError("CONFLICT", "Request with this idempotencyKey is still in progress; retry");
    }

    const result = toJsonSafe(await fn(tx));
    await tx.idempotencyRecord.update({
      where: { tenantId_key: { tenantId: args.tenantId, key: args.key } },
      data: { status: "COMPLETED", response: (result ?? Prisma.JsonNull) as Prisma.InputJsonValue },
    });
    return { replayed: false, result };
  }, TX_OPTS);
}
