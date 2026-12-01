import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { StaffContext } from "@/server/context";
import { createTestDb } from "../support/testdb";

/**
 * Proves "offline sales sync without duplicates" end to end:
 * the REAL register outbox (src/components/pos/offline/outbox.ts) replays into the REAL
 * server services on real Postgres. IndexedDB is replaced by an in-memory store, and the
 * HTTP client by a router that calls the services, with injectable network failures.
 */

// ---- in-memory IndexedDB stand-in ----
const store = new Map<string, { id: string; createdAt: string }>();
vi.mock("@/components/pos/offline/idb", () => ({
  outboxStore: {
    all: async () => [...store.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((x) => structuredClone(x)),
    put: async (v: { id: string; createdAt: string }) => void store.set(v.id, structuredClone(v)),
    del: async (id: string) => void store.delete(id),
  },
  kv: { get: async () => undefined, set: async () => undefined, del: async () => undefined },
}));

// ---- fake network: routes to the real services; can "lose" a response after the server committed ----
let ctx: StaffContext;
let S: { orders: typeof import("@/server/services/orders"); errors: typeof import("@/server/errors") };
const net = { offline: false, dropResponseOnce: new Set<string>(), calls: [] as string[] };

vi.mock("@/components/pos/api", async (orig) => {
  const real = await orig<typeof import("@/components/pos/api")>();
  return {
    ...real,
    api: async (path: string, init: { body?: Record<string, unknown> } = {}) => {
      if (net.offline) throw new real.ApiError("NETWORK", "No connection to the server", 0);
      const body = JSON.parse(JSON.stringify(init.body ?? {}));
      let result: unknown;
      try {
        const pay = path.match(/^\/api\/pos\/orders\/([0-9a-f-]+)\/payments$/);
        if (path === "/api/pos/orders") result = await S.orders.createOrder(ctx, body);
        else if (pay) result = await S.orders.addCashPayment(ctx, { orderId: pay[1]!, ...body });
        else throw new Error(`unexpected path ${path}`);
      } catch (e) {
        if (e instanceof S.errors.AppError) throw new real.ApiError(e.code, e.message, e.status, e.details ?? null);
        throw e;
      }
      net.calls.push(path);
      const kind = path === "/api/pos/orders" ? "order" : "payment";
      if (net.dropResponseOnce.delete(kind)) throw new real.ApiError("NETWORK", "No connection to the server", 0); // server DID commit
      return JSON.parse(JSON.stringify(result));
    },
  };
});

let prisma: PrismaClient;
let outbox: typeof import("@/components/pos/offline/outbox");
let productId: string;

async function queueSale(qty = "1", tendered = "100.00") {
  const id = randomUUID();
  await outbox.enqueueSale({
    id,
    createdAt: new Date().toISOString(),
    staffId: ctx.staffId,
    staffName: "Owner",
    orderKey: randomUUID(),
    paymentKey: randomUUID(),
    cart: { orderType: "RETAIL", lines: [{ productId, quantity: qty }], note: `Offline sale ${outbox.offlineRef(id)}` },
    tendered,
    total: "0",
  });
  return id;
}

const counts = async () => ({
  orders: await prisma.order.count({ where: { tenantId: ctx.tenantId } }),
  payments: await prisma.orderPayment.count({ where: { tenantId: ctx.tenantId } }),
  completed: await prisma.order.count({ where: { tenantId: ctx.tenantId, status: "COMPLETED" } }),
  stock: (await prisma.stockLevel.findFirst({ where: { productId } }))!.quantity.toString(),
  receipts: (await prisma.order.findMany({ where: { tenantId: ctx.tenantId, receiptNumber: { not: null } }, select: { receiptNumber: true }, orderBy: { receiptNumber: "asc" } })).map((o) => Number(o.receiptNumber)),
});

beforeAll(async () => {
  ({ prisma } = await createTestDb());
  S = { orders: await import("@/server/services/orders"), errors: await import("@/server/errors") };
  const onboarding = await import("@/server/services/onboarding");
  const auth = await import("@/server/services/auth");
  const shifts = await import("@/server/services/shifts");
  const stock = await import("@/server/services/stock");
  outbox = await import("@/components/pos/offline/outbox");

  const r = await onboarding.provisionTenant({
    businessName: "Offline Test",
    slug: "offline-test",
    preset: "RETAIL_CONVENIENCE",
    plan: "GROWTH",
    owner: { authUserId: "00000000-0000-4000-8000-0000000000ff", displayName: "Owner", email: "o@off.test", pin: "246810" },
    branch: { name: "Main", code: "MAIN" },
  });
  const bo = await auth.resolveBackOfficeContext("00000000-0000-4000-8000-0000000000ff");
  const pc = await prisma.unitOfMeasure.findFirstOrThrow({ where: { tenantId: r.tenantId, code: "pc" } });
  productId = (await prisma.product.create({ data: { tenantId: r.tenantId, baseUnitId: pc.id, sku: "H2O", name: "Water", price: "20.00" } })).id;
  await stock.adjustStock({ ...bo, branchId: r.branchId, terminalId: null }, { idempotencyKey: randomUUID(), productId, type: "RESTOCK", quantity: "100", reasonCode: "OPENING" });
  const { deviceToken } = await auth.pairTerminal(bo, { branchId: r.branchId, name: "Front", code: "F1" });
  const t = await auth.authenticateTerminal(deviceToken);
  ctx = { ...t, staffId: bo.staffId, permissions: bo.permissions };
  await expect((await import("@/server/services/modules")).isModuleEnabled(prisma, r.tenantId, "OFFLINE_MODE")).resolves.toBe(true);
  await shifts.openShift(ctx, { idempotencyKey: randomUUID(), openingFloat: "500.00" });
}, 60_000);

afterAll(async () => prisma?.$disconnect());

beforeEach(() => {
  net.offline = false;
  net.dropResponseOnce.clear();
  net.calls = [];
});

describe("offline sales sync without duplicates", () => {
  it("while offline, sales stay queued; on reconnect each becomes exactly one completed sale", async () => {
    net.offline = true;
    await queueSale("2", "40.00");
    await queueSale("1", "50.00");
    const r1 = await outbox.syncOutbox();
    expect(r1).toMatchObject({ sent: 0, remaining: 2 });
    expect((await counts()).orders).toBe(0);

    net.offline = false;
    const r2 = await outbox.syncOutbox();
    expect(r2).toMatchObject({ sent: 2, failed: 0, remaining: 0 });
    const c = await counts();
    expect(c).toMatchObject({ orders: 2, payments: 2, completed: 2, stock: "97", receipts: [1, 2] });
    expect(store.size).toBe(0);

    // Syncing again sends nothing.
    await outbox.syncOutbox();
    expect(await counts()).toEqual(c);
  });

  it("connection dies AFTER the server saved the order: the retry reuses it, no second order", async () => {
    await queueSale();
    net.dropResponseOnce.add("order");
    const first = await outbox.syncOutbox();
    expect(first).toMatchObject({ sent: 0, remaining: 1 }); // register never got the answer, keeps it queued
    expect((await counts()).orders).toBe(3); // ...but the server did create it

    await outbox.syncOutbox();
    const c = await counts();
    expect(c).toMatchObject({ orders: 3, payments: 3, completed: 3, stock: "96", receipts: [1, 2, 3] });
    expect(store.size).toBe(0);
  });

  it("connection dies AFTER the server took the cash: the retry does not charge twice or deduct stock twice", async () => {
    await queueSale();
    net.dropResponseOnce.add("payment");
    await outbox.syncOutbox();
    expect(store.size).toBe(1);
    const mid = await counts();
    expect(mid).toMatchObject({ orders: 4, payments: 4, completed: 4, stock: "95" });

    await outbox.syncOutbox();
    expect(await counts()).toEqual({ ...mid, receipts: [1, 2, 3, 4] });
    expect(store.size).toBe(0);
  });

  it("two syncs started at the same time (reconnect + 30s timer) send each sale once", async () => {
    await queueSale();
    await queueSale();
    const [a, b] = await Promise.all([outbox.syncOutbox(), outbox.syncOutbox()]);
    expect(a).toBe(b); // single-flight: the same run
    const c = await counts();
    expect(c).toMatchObject({ orders: 6, payments: 6, completed: 6, stock: "93", receipts: [1, 2, 3, 4, 5, 6] });
    expect(net.calls.filter((p) => p === "/api/pos/orders")).toHaveLength(2);
  });

  it("the same sale submitted twice by hand (same keys) is still one sale", async () => {
    const orderKey = randomUUID();
    const paymentKey = randomUUID();
    const cart = { orderType: "RETAIL" as const, lines: [{ productId, quantity: "1" }] };
    for (let i = 0; i < 2; i++) {
      const o = await S.orders.createOrder(ctx, { idempotencyKey: orderKey, cart, clientCreatedAt: "2026-12-01T01:00:00.000Z" });
      await S.orders.addCashPayment(ctx, { orderId: o.id, idempotencyKey: paymentKey, tendered: "20.00", offline: true });
    }
    expect(await counts()).toMatchObject({ orders: 7, payments: 7, completed: 7, stock: "92" });
  });

  it("reusing a key for a DIFFERENT sale is rejected, not silently merged", async () => {
    const key = randomUUID();
    await S.orders.createOrder(ctx, { idempotencyKey: key, cart: { orderType: "RETAIL", lines: [{ productId, quantity: "1" }] } });
    await expect(S.orders.createOrder(ctx, { idempotencyKey: key, cart: { orderType: "RETAIL", lines: [{ productId, quantity: "5" }] } })).rejects.toMatchObject({ code: "IDEMPOTENCY_MISMATCH" });
  });
});
