import { createHmac, randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GatewayAdapter } from "@/server/payments/gateway";
import { createTestDb } from "../support/testdb";

/**
 * End-to-end through the real services on real Postgres (PGlite): onboarding, modules,
 * PIN auth + lockout, shift, recipe checkout, split cash, idempotency, refund + restock,
 * SC/PWD, manager override void, gateway + signed webhook, blind close, Z reading,
 * attendance, plan downgrade. Steps share state and run in order.
 */

let prisma: PrismaClient;
let S: {
  onboarding: typeof import("@/server/services/onboarding");
  auth: typeof import("@/server/services/auth");
  modules: typeof import("@/server/services/modules");
  orders: typeof import("@/server/services/orders");
  shifts: typeof import("@/server/services/shifts");
  stock: typeof import("@/server/services/stock");
  attendance: typeof import("@/server/services/attendance");
  creds: typeof import("@/server/payments/credentials");
  webhook: typeof import("@/server/payments/webhook");
  crypto: typeof import("@/server/security/crypto");
  errors: typeof import("@/server/errors");
};

const OWNER_PIN = "246810";
const CASHIER_PIN = "1357";
const WEBHOOK_SECRET = "whsk_test_integration";

// Shared state across steps
const st = {} as {
  tenantId: string;
  branchId: string;
  ownerId: string;
  cashierId: string;
  terminalCtx: import("@/server/context").TerminalContext;
  owner: import("@/server/context").StaffContext;
  cashier: import("@/server/context").StaffContext;
  latteId: string;
  beansId: string;
  milkId: string;
  extraShotId: string;
  order1: { id: string; lines: { id: string }[] };
  shiftId: string;
};

// Fake gateway: records calls; webhook drives the state.
const gatewayCalls: string[] = [];
const fakeAdapter: GatewayAdapter = {
  async createIntent(i) {
    gatewayCalls.push(`create:${i.paymentId}`);
    return { intentId: `pi_${i.paymentId.slice(0, 8)}`, qrImage: "data:image/png;base64,QR", expiresAt: new Date(Date.now() + 900_000) };
  },
  async retrieveIntent() {
    return { status: "PENDING" };
  },
  async refund(i) {
    gatewayCalls.push(`refund:${i.providerPaymentId}:${i.amount.toFixed(2)}`);
    return { providerRefundId: `ref_${i.idempotencyKey.slice(0, 8)}`, status: "PENDING" };
  },
};
const deps = { gatewayFor: async () => ({ adapter: fakeAdapter, isLive: false }) };

async function expectAppError(p: Promise<unknown>, code: string, detailsMatch?: Record<string, unknown>) {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(S.errors.AppError);
    expect((e as InstanceType<typeof S.errors.AppError>).code).toBe(code);
    if (detailsMatch) expect((e as InstanceType<typeof S.errors.AppError>).details).toMatchObject(detailsMatch);
    return;
  }
  throw new Error(`expected AppError ${code}`);
}

async function onHand(productId: string) {
  const row = await prisma.stockLevel.findUnique({ where: { branchId_productId: { branchId: st.branchId, productId } } });
  return row ? row.quantity.toString() : "0";
}

beforeAll(async () => {
  ({ prisma } = await createTestDb());
  S = {
    onboarding: await import("@/server/services/onboarding"),
    auth: await import("@/server/services/auth"),
    modules: await import("@/server/services/modules"),
    orders: await import("@/server/services/orders"),
    shifts: await import("@/server/services/shifts"),
    stock: await import("@/server/services/stock"),
    attendance: await import("@/server/services/attendance"),
    creds: await import("@/server/payments/credentials"),
    webhook: await import("@/server/payments/webhook"),
    crypto: await import("@/server/security/crypto"),
    errors: await import("@/server/errors"),
  };
}, 60_000);

afterAll(async () => {
  await prisma?.$disconnect();
});

describe.sequential("POS end-to-end on Postgres", () => {
  it("provisions a café on GROWTH from its preset", async () => {
    const r = await S.onboarding.provisionTenant({
      businessName: "Kape Uno",
      slug: "kape-uno",
      preset: "CAFE_QSR",
      plan: "GROWTH",
      owner: { authUserId: randomUUID(), displayName: "Ana Owner", email: "ana@example.com", pin: OWNER_PIN },
      branch: { name: "Main", code: "main" },
    });
    Object.assign(st, { tenantId: r.tenantId, branchId: r.branchId, ownerId: r.ownerStaffId });
    expect(r.enabledModules).toEqual(expect.arrayContaining(["POS_CORE", "CASH_PAYMENTS", "INVENTORY", "RECIPES_BOM", "ONLINE_GATEWAY_PAYMENTS", "ATTENDANCE"]));
    expect(r.skippedModules.map((s) => s.key)).toEqual(["KITCHEN_DISPLAY"]); // add-on on GROWTH
    expect(await prisma.role.count({ where: { tenantId: r.tenantId } })).toBe(3);
    expect(await prisma.category.count({ where: { tenantId: r.tenantId } })).toBe(5);

    await expectAppError(
      S.onboarding.provisionTenant({
        businessName: "Dup",
        slug: "kape-uno",
        preset: "RETAIL_CONVENIENCE",
        plan: "STARTER",
        owner: { authUserId: randomUUID(), displayName: "X", email: "x@example.com", pin: "1111" },
        branch: { name: "B", code: "b" },
      }),
      "CONFLICT",
    );
  });

  it("pairs a terminal and authenticates staff by PIN, with lockout", async () => {
    const owner = await prisma.staff.findUniqueOrThrow({ where: { id: st.ownerId } });
    const bo = await S.auth.resolveBackOfficeContext(owner.authUserId!);
    const { deviceToken } = await S.auth.pairTerminal(bo, { branchId: st.branchId, name: "Counter 1", code: "t1" });
    const stored = await prisma.terminal.findFirstOrThrow({ where: { tenantId: st.tenantId } });
    expect(stored.deviceTokenHash).toBe(S.crypto.sha256Hex(deviceToken));
    st.terminalCtx = await S.auth.authenticateTerminal(deviceToken, "192.168.1.10");
    await expectAppError(S.auth.authenticateTerminal("forged-token"), "UNAUTHENTICATED");

    const cashierRole = await prisma.role.findFirstOrThrow({ where: { tenantId: st.tenantId, name: "CASHIER" } });
    const cashier = await prisma.staff.create({
      data: {
        tenantId: st.tenantId,
        roleId: cashierRole.id,
        employeeCode: "0002",
        displayName: "Ben Cashier",
        pinHash: await S.crypto.hashPin(CASHIER_PIN, Buffer.from(process.env.PIN_PEPPER!, "base64")),
        branches: { create: { branchId: st.branchId } },
      },
    });
    st.cashierId = cashier.id;

    // 5 wrong PINs -> locked; correct PIN still refused while locked.
    for (let i = 0; i < 4; i++) await expectAppError(S.auth.pinLogin(st.terminalCtx, { staffId: cashier.id, pin: "0000" }), "UNAUTHENTICATED");
    await expectAppError(S.auth.pinLogin(st.terminalCtx, { staffId: cashier.id, pin: "0000" }), "LOCKED");
    await expectAppError(S.auth.pinLogin(st.terminalCtx, { staffId: cashier.id, pin: CASHIER_PIN }), "LOCKED");
    expect(await prisma.staffActivityLog.count({ where: { actionType: "AUTH_PIN_FAILED", actorStaffId: cashier.id } })).toBe(4);
    expect(await prisma.staffActivityLog.count({ where: { actionType: "AUTH_PIN_LOCKED", actorStaffId: cashier.id } })).toBe(1);

    // Lock expires -> fresh window (one more wrong PIN does not re-lock).
    await prisma.staff.update({ where: { id: cashier.id }, data: { pinLockedUntil: new Date(Date.now() - 1000) } });
    await expectAppError(S.auth.pinLogin(st.terminalCtx, { staffId: cashier.id, pin: "0000" }), "UNAUTHENTICATED");
    const cashierLogin = await S.auth.pinLogin(st.terminalCtx, { staffId: cashier.id, pin: CASHIER_PIN });
    expect((await prisma.staff.findUniqueOrThrow({ where: { id: cashier.id } })).pinFailedCount).toBe(0);
    st.cashier = await S.auth.resolveStaffContext(st.terminalCtx, cashierLogin.sessionToken);

    const ownerLogin = await S.auth.pinLogin(st.terminalCtx, { staffId: st.ownerId, pin: OWNER_PIN });
    st.owner = await S.auth.resolveStaffContext(st.terminalCtx, ownerLogin.sessionToken);
    // Session is bound to its terminal.
    await expectAppError(S.auth.resolveStaffContext({ ...st.terminalCtx, terminalId: randomUUID() }, ownerLogin.sessionToken), "UNAUTHENTICATED");
  });

  it("seeds a recipe catalog and restocks via the ledger", async () => {
    const units = new Map((await prisma.unitOfMeasure.findMany({ where: { tenantId: st.tenantId } })).map((u) => [u.code, u.id]));
    const beans = await prisma.product.create({ data: { tenantId: st.tenantId, baseUnitId: units.get("g")!, sku: "BEANS", name: "Espresso beans", price: "0", isSellable: false } });
    const milk = await prisma.product.create({ data: { tenantId: st.tenantId, baseUnitId: units.get("ml")!, sku: "MILK", name: "Milk", price: "0", isSellable: false } });
    const latte = await prisma.product.create({
      data: {
        tenantId: st.tenantId,
        baseUnitId: units.get("pc")!,
        sku: "LATTE",
        name: "Latte",
        price: "112.00",
        isRecipe: true,
        recipe: { create: [{ ingredientId: beans.id, unitId: units.get("g")!, quantity: "18" }, { ingredientId: milk.id, unitId: units.get("L")!, quantity: "0.2" }] },
      },
    });
    const group = await prisma.modifierGroup.create({
      data: { tenantId: st.tenantId, name: "Extras", minSelect: 0, maxSelect: 2, modifiers: { create: [{ name: "Extra shot", priceDelta: "30.00", stockProductId: beans.id, stockQuantity: "18" }] } },
      include: { modifiers: true },
    });
    await prisma.productModifierGroup.create({ data: { productId: latte.id, modifierGroupId: group.id } });
    Object.assign(st, { latteId: latte.id, beansId: beans.id, milkId: milk.id, extraShotId: group.modifiers[0]!.id });

    // Cashier lacks stock.adjust -> needs manager PIN.
    await expectAppError(
      S.stock.adjustStock(st.cashier, { idempotencyKey: randomUUID(), productId: beans.id, type: "RESTOCK", quantity: "1000", reasonCode: "DELIVERY" }),
      "FORBIDDEN",
      { requiresOverride: true },
    );
    await S.stock.adjustStock(st.cashier, { idempotencyKey: randomUUID(), productId: beans.id, type: "RESTOCK", quantity: "1000", reasonCode: "DELIVERY", override: { managerStaffId: st.ownerId, pin: OWNER_PIN } });
    await S.stock.adjustStock(st.owner, { idempotencyKey: randomUUID(), productId: milk.id, type: "RESTOCK", quantity: "1000", reasonCode: "DELIVERY" });
    expect(await onHand(beans.id)).toBe("1000");
    const log = await prisma.staffActivityLog.findFirstOrThrow({ where: { actionType: "STOCK_ADJUSTED", entityId: beans.id } });
    expect(log.actorStaffId).toBe(st.cashierId);
    expect(log.approverStaffId).toBe(st.ownerId);
  });

  it("refuses sales without an open shift, then opens one", async () => {
    const cart = { orderType: "TAKEOUT" as const, lines: [{ productId: st.latteId, quantity: "1" }] };
    await expectAppError(S.orders.createOrder(st.cashier, { idempotencyKey: randomUUID(), cart }), "INVALID_STATE", { requiresShift: true });
    const key = randomUUID();
    const s = await S.shifts.openShift(st.cashier, { idempotencyKey: key, openingFloat: "1000.00" });
    const again = await S.shifts.openShift(st.cashier, { idempotencyKey: key, openingFloat: "1000.00" });
    expect(again.shiftId).toBe(s.shiftId); // idempotent replay
    st.shiftId = s.shiftId;
  });

  it("checkout: recipe + modifier pricing, idempotent create, split cash, BOM deduction", async () => {
    const key = randomUUID();
    const cart = { orderType: "TAKEOUT" as const, lines: [{ productId: st.latteId, quantity: "2", modifierIds: [st.extraShotId] }] };
    const o = (await S.orders.createOrder(st.cashier, { idempotencyKey: key, cart })) as unknown as { id: string; totalAmount: string; vatableSales: string; vatAmount: string; lines: { id: string }[] };
    expect(o.totalAmount).toBe("284");
    expect(o.vatableSales).toBe("253.57");
    expect(o.vatAmount).toBe("30.43");

    // Replay returns the same order; reuse with a different payload is rejected.
    const replay = (await S.orders.createOrder(st.cashier, { idempotencyKey: key, cart })) as unknown as { id: string };
    expect(replay.id).toBe(o.id);
    await expectAppError(S.orders.createOrder(st.cashier, { idempotencyKey: key, cart: { ...cart, lines: [{ productId: st.latteId, quantity: "1" }] } }), "IDEMPOTENCY_MISMATCH");
    expect(await prisma.order.count({ where: { tenantId: st.tenantId } })).toBe(1);

    const p1 = await S.orders.addCashPayment(st.cashier, { orderId: o.id, idempotencyKey: randomUUID(), tendered: "100.00" });
    expect(p1.order.status).toBe("PARTIALLY_PAID");
    expect(await onHand(st.beansId)).toBe("1000"); // nothing deducted until COMPLETED

    const p2 = await S.orders.addCashPayment(st.cashier, { orderId: o.id, idempotencyKey: randomUUID(), tendered: "500.00" });
    expect(p2.change).toBe("316.00");
    expect(p2.order.status).toBe("COMPLETED");
    expect((p2.order as unknown as { receiptNumber: string }).receiptNumber).toBe("1");
    // beans: 2 x (18 recipe + 18 extra shot) = 72 ; milk: 2 x 0.2 L = 400 ml
    expect(await onHand(st.beansId)).toBe("928");
    expect(await onHand(st.milkId)).toBe("600");
    const term = await prisma.terminal.findUniqueOrThrow({ where: { id: st.terminalCtx.terminalId } });
    expect(term.grandTotalAccumulated.toString()).toBe("284");
    await expectAppError(S.orders.addCashPayment(st.cashier, { orderId: o.id, idempotencyKey: randomUUID(), tendered: "1.00" }), "INVALID_STATE");

    st.order1 = { id: o.id, lines: o.lines };
  });

  it("DB triggers protect the completed sale and the ledger", async () => {
    await expect(prisma.orderLineItem.update({ where: { id: st.order1.lines[0]!.id }, data: { unitPrice: "1" } })).rejects.toThrow(/immutable/);
    await expect(prisma.stockLedgerEntry.updateMany({ where: { tenantId: st.tenantId }, data: { note: "x" } })).rejects.toThrow(/append-only/);
    await expect(prisma.terminal.update({ where: { id: st.terminalCtx.terminalId }, data: { grandTotalAccumulated: "0" } })).rejects.toThrow(/non-resettable/);
  });

  it("partial refund with restock: exact amount, LIFO tender, cash drawer", async () => {
    const r = await S.orders.refundOrder(
      st.cashier,
      { orderId: st.order1.id, idempotencyKey: randomUUID(), lines: [{ orderLineId: st.order1.lines[0]!.id, quantity: "1" }], reason: "Wrong order", restock: true, override: { managerStaffId: st.ownerId, pin: OWNER_PIN } },
      deps,
    );
    expect(r.amount).toBe("142.00");
    expect(r.status).toBe("COMPLETED");
    expect(await onHand(st.beansId)).toBe("964");
    expect(await onHand(st.milkId)).toBe("800");
    const order = await prisma.order.findUniqueOrThrow({ where: { id: st.order1.id }, include: { payments: { orderBy: { capturedAt: "asc" } } } });
    expect(order.status).toBe("PARTIALLY_REFUNDED");
    expect(order.payments.map((p) => [p.amountApplied.toString(), p.amountRefunded.toString(), p.status])).toEqual([
      ["100", "0", "CAPTURED"],
      ["184", "142", "PARTIALLY_REFUNDED"],
    ]);
    // Refunding more than remains is refused.
    await expectAppError(
      S.orders.refundOrder(st.owner, { orderId: st.order1.id, idempotencyKey: randomUUID(), lines: [{ orderLineId: st.order1.lines[0]!.id, quantity: "2" }], reason: "x", restock: false }, deps),
      "BAD_REQUEST",
    );
  });

  it("SC/PWD order: VAT removed, 20% off, beneficiary recorded", async () => {
    const o = (await S.orders.createOrder(st.cashier, {
      idempotencyKey: randomUUID(),
      cart: { orderType: "TAKEOUT", lines: [{ productId: st.latteId, quantity: "1" }], scPwd: { beneficiaries: [{ type: "SENIOR_CITIZEN", name: "Lola Nena", idNo: "SC-12345" }] } },
    })) as unknown as { id: string; totalAmount: string; vatExemptSales: string; vatAmount: string; discounts: { scope: string; amount: string; beneficiaryIdNo: string }[] };
    expect(o.totalAmount).toBe("80");
    expect(o.vatExemptSales).toBe("80");
    expect(o.vatAmount).toBe("0");
    expect(o.discounts).toEqual([expect.objectContaining({ scope: "SENIOR_CITIZEN", amount: "20", beneficiaryIdNo: "SC-12345" })]);
    const paid = await S.orders.addCashPayment(st.cashier, { orderId: o.id, idempotencyKey: randomUUID(), tendered: "80.00" });
    expect(paid.order.status).toBe("COMPLETED");
  });

  it("void needs a manager PIN; returns cash and stock; dual-attributed", async () => {
    const o = (await S.orders.createOrder(st.cashier, { idempotencyKey: randomUUID(), cart: { orderType: "TAKEOUT", lines: [{ productId: st.latteId, quantity: "1" }] } })) as unknown as { id: string };
    await S.orders.addCashPayment(st.cashier, { orderId: o.id, idempotencyKey: randomUUID(), tendered: "112.00" });
    const beansBefore = await onHand(st.beansId);

    await expectAppError(S.orders.voidOrder(st.cashier, { orderId: o.id, reason: "Customer left" }), "FORBIDDEN", { requiresOverride: true });
    await expectAppError(S.orders.voidOrder(st.cashier, { orderId: o.id, reason: "Customer left", override: { managerStaffId: st.ownerId, pin: "999999" } }), "UNAUTHENTICATED");
    const v = await S.orders.voidOrder(st.cashier, { orderId: o.id, reason: "Customer left", override: { managerStaffId: st.ownerId, pin: OWNER_PIN } });
    expect(v.status).toBe("VOIDED");
    expect(Number(await onHand(st.beansId))).toBe(Number(beansBefore) + 18);
    const log = await prisma.staffActivityLog.findFirstOrThrow({ where: { actionType: "ORDER_VOIDED", entityId: o.id } });
    expect([log.actorStaffId, log.approverStaffId]).toEqual([st.cashierId, st.ownerId]);
    const reversal = await prisma.cashMovement.findFirstOrThrow({ where: { shiftId: st.shiftId, reasonCode: "VOID_REVERSAL" } });
    expect(reversal.amount.toString()).toBe("112");
  });

  it("online payment: pending reservation, signed webhook completes the order, dedupe, bad signature", async () => {
    const owner = await prisma.staff.findUniqueOrThrow({ where: { id: st.ownerId } });
    const bo = await S.auth.resolveBackOfficeContext(owner.authUserId!);
    await S.creds.saveGatewayCredential(bo, { provider: "PAYMONGO", isLive: false, secretKey: "sk_test_123", webhookSecret: WEBHOOK_SECRET });
    const row = await prisma.gatewayCredential.findFirstOrThrow({ where: { tenantId: st.tenantId } });
    expect(row.ciphertext).not.toContain("sk_test_123");

    const o = (await S.orders.createOrder(st.cashier, { idempotencyKey: randomUUID(), cart: { orderType: "TAKEOUT", lines: [{ productId: st.latteId, quantity: "1" }] } })) as unknown as { id: string };
    const pay = await S.orders.createGatewayPayment(st.cashier, { orderId: o.id, idempotencyKey: randomUUID(), amount: "112.00", method: "qrph" }, deps);
    expect(pay.status).toBe("PENDING");
    expect(pay.qrImage).toBe("data:image/png;base64,QR");
    // The pending QR reserves the balance: no double collection.
    await expectAppError(S.orders.addCashPayment(st.cashier, { orderId: o.id, idempotencyKey: randomUUID(), tendered: "112.00" }), "INVALID_STATE");

    const intentId = (await prisma.orderPayment.findUniqueOrThrow({ where: { id: pay.id } })).providerIntentId!;
    const body = JSON.stringify({ data: { id: "evt_int_1", attributes: { type: "payment.paid", livemode: false, data: { id: "pay_int_1", type: "payment", attributes: { payment_intent_id: intentId, amount: 11200, status: "paid" } } } } });
    const t = Math.floor(Date.now() / 1000);
    const sig = `t=${t},te=${createHmac("sha256", WEBHOOK_SECRET).update(`${t}.${body}`).digest("hex")},li=`;

    expect((await S.webhook.handlePayMongoWebhook(st.tenantId, body, `t=${t},te=${"0".repeat(64)},li=`)).status).toBe(401);
    const first = await S.webhook.handlePayMongoWebhook(st.tenantId, body, sig);
    expect(first).toEqual({ status: 200, body: { ok: true } });
    const done = await prisma.order.findUniqueOrThrow({ where: { id: o.id } });
    expect(done.status).toBe("COMPLETED");
    const dup = await S.webhook.handlePayMongoWebhook(st.tenantId, body, sig);
    expect(dup.body.duplicate).toBe(true);
    expect(await prisma.orderPayment.count({ where: { orderId: o.id, status: "CAPTURED" } })).toBe(1);

    // Refund of a gateway sale goes to the provider after commit.
    const line = await prisma.orderLineItem.findFirstOrThrow({ where: { orderId: o.id } });
    const r = await S.orders.refundOrder(st.owner, { orderId: o.id, idempotencyKey: randomUUID(), lines: [{ orderLineId: line.id, quantity: "1" }], reason: "Duplicate charge", restock: true }, deps);
    expect(r.status).toBe("PENDING");
    expect(gatewayCalls).toContain("refund:pay_int_1:112.00");
    const tender = await prisma.refundTender.findFirstOrThrow({ where: { refundId: r.refundId } });
    expect(tender.affectsDrawer).toBe(false);
    // Provider confirms via webhook -> refund completes.
    const rbody = JSON.stringify({ data: { id: "evt_int_2", attributes: { type: "payment.refund.updated", livemode: false, data: { id: tender.providerRefundId, type: "refund", attributes: { status: "succeeded", payment_id: "pay_int_1" } } } } });
    const rsig = `t=${t},te=${createHmac("sha256", WEBHOOK_SECRET).update(`${t}.${rbody}`).digest("hex")}`;
    expect((await S.webhook.handlePayMongoWebhook(st.tenantId, rbody, rsig)).status).toBe(200);
    expect((await prisma.refund.findUniqueOrThrow({ where: { id: r.refundId } })).status).toBe("COMPLETED");
  });

  it("module toggles: dependency and permission rules, non-destructive disable", async () => {
    const owner = await prisma.staff.findUniqueOrThrow({ where: { id: st.ownerId } });
    const bo = await S.auth.resolveBackOfficeContext(owner.authUserId!);
    await expectAppError(S.modules.setModuleEnabled({ ...bo, permissions: [] }, { key: "INVENTORY", enabled: false }), "FORBIDDEN");
    await expectAppError(S.modules.setModuleEnabled(bo, { key: "INVENTORY", enabled: false }), "CONFLICT", { reason: "HAS_DEPENDENTS" });
    await expectAppError(S.modules.setModuleEnabled(bo, { key: "MULTI_BRANCH", enabled: true }), "NOT_ENTITLED", { requiredPlan: "PRO" });

    const ledgerBefore = await prisma.stockLedgerEntry.count({ where: { tenantId: st.tenantId } });
    await S.modules.setModuleEnabled(bo, { key: "RECIPES_BOM", enabled: false });
    await S.modules.setModuleEnabled(bo, { key: "INVENTORY", enabled: false });
    // Sale while inventory is OFF: no stock movements; history untouched.
    const o = (await S.orders.createOrder(st.cashier, { idempotencyKey: randomUUID(), cart: { orderType: "TAKEOUT", lines: [{ productId: st.latteId, quantity: "1" }] } })) as unknown as { id: string };
    await S.orders.addCashPayment(st.cashier, { orderId: o.id, idempotencyKey: randomUUID(), tendered: "112.00" });
    expect(await prisma.stockLedgerEntry.count({ where: { tenantId: st.tenantId } })).toBe(ledgerBefore);
    await expectAppError(S.stock.adjustStock(st.owner, { idempotencyKey: randomUUID(), productId: st.beansId, type: "RESTOCK", quantity: "1", reasonCode: "X" }), "MODULE_DISABLED");

    await S.modules.setModuleEnabled(bo, { key: "INVENTORY", enabled: true });
    const states = await S.modules.setModuleEnabled(bo, { key: "RECIPES_BOM", enabled: true });
    expect(states.find((s) => s.key === "RECIPES_BOM")).toMatchObject({ enabled: true, version: 2 });
    expect(await prisma.staffActivityLog.count({ where: { tenantId: st.tenantId, actionType: { in: ["MODULE_ENABLED", "MODULE_DISABLED"] } } })).toBe(4);
  });

  it("blind close reveals variance only to permitted staff; Z reading ties to the grand total", async () => {
    // Cash in drawer: 1000 float + 100 + 184 (order1) + 80 (SC) + 112 (voided) + 112 (inventory-off sale)
    //                 - 142 cash refund - 112 void reversal = 1334.00
    const closed = await S.shifts.closeShift(st.cashier, { shiftId: st.shiftId, countedCash: "1330.00" });
    expect(closed).toEqual({ closed: true, countedCash: "1330.00" }); // cashier: blind
    const shift = await prisma.shift.findUniqueOrThrow({ where: { id: st.shiftId } });
    expect(shift.expectedCash!.toString()).toBe("1334");
    expect(shift.variance!.toString()).toBe("-4");

    await expectAppError(S.shifts.generateZReading(st.cashier), "FORBIDDEN", { requiresOverride: true });
    const z = (await S.shifts.generateZReading(st.owner)) as Record<string, unknown>;
    expect(z.zCounter).toBe(1);
    expect(z.beginningReceipt).toBe("1");
    expect(z.endingReceipt).toBe("5");
    // GT = every receipted total: 284 + 80 + 112 + 112 + 112
    expect(z.endingGrandTotal).toBe("700.00");
    expect(z.beginningGrandTotal).toBe("0.00");
    expect(z.voidTotal).toBe("112.00");
    expect(z.refundTotal).toBe("254.00");
    // net = 700 - 112 void - 254 refunds
    expect(z.netSales).toBe("334.00");
    await expect(prisma.shiftReading.updateMany({ data: { netSales: "0" } })).rejects.toThrow(/append-only/);
  });

  it("attendance: clock in/out by PIN, idempotent punches, no double clock-in", async () => {
    const key = randomUUID();
    const a = await S.attendance.clockIn(st.terminalCtx, { staffId: st.cashierId, pin: CASHIER_PIN, idempotencyKey: key });
    const replay = await S.attendance.clockIn(st.terminalCtx, { staffId: st.cashierId, pin: CASHIER_PIN, idempotencyKey: key });
    expect(replay.id).toBe(a.id);
    await expectAppError(S.attendance.clockIn(st.terminalCtx, { staffId: st.cashierId, pin: CASHIER_PIN, idempotencyKey: randomUUID() }), "INVALID_STATE");
    await S.attendance.toggleBreak(st.terminalCtx, { staffId: st.cashierId, pin: CASHIER_PIN, idempotencyKey: randomUUID(), action: "START" });
    const out = await S.attendance.clockOut(st.terminalCtx, { staffId: st.cashierId, pin: CASHIER_PIN, idempotencyKey: randomUUID() });
    expect(out.status).toBe("CLOCKED_OUT");
    expect(out.workedMinutes).toBe(0);
  });

  it("plan downgrade disables non-entitled modules without deleting data", async () => {
    const lost = await S.modules.applyPlanChange(st.tenantId, "STARTER");
    expect(lost).toEqual(expect.arrayContaining(["RECIPES_BOM", "ONLINE_GATEWAY_PAYMENTS", "ATTENDANCE"]));
    expect(await prisma.recipeComponent.count({ where: { productId: st.latteId } })).toBe(2);
    expect(await S.modules.isModuleEnabled(prisma, st.tenantId, "INVENTORY")).toBe(true);
  });

  it("RLS: a Supabase user only sees their own tenant", async () => {
    // A second tenant must be invisible.
    await S.onboarding.provisionTenant({
      businessName: "Other Shop",
      slug: "other-shop",
      preset: "RETAIL_CONVENIENCE",
      plan: "STARTER",
      owner: { authUserId: randomUUID(), displayName: "Other", email: "o@example.com", pin: "4321" },
      branch: { name: "Main", code: "main" },
    });
    expect(await prisma.tenant.count()).toBe(2);

    const owner = await prisma.staff.findUniqueOrThrow({ where: { id: st.ownerId } });
    const asOwner = <T,>(sql: string) =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE authenticated`);
        await tx.$executeRawUnsafe(`SELECT set_config('request.jwt.claim.sub', '${owner.authUserId}', true)`);
        return tx.$queryRawUnsafe<T[]>(sql);
      });
    const tenants = await asOwner<{ id: string }>(`SELECT id FROM "Tenant"`);
    expect(tenants.map((t) => t.id)).toEqual([st.tenantId]);
    const orders = await asOwner<{ n: bigint }>(`SELECT count(*)::bigint AS n FROM "Order"`);
    expect(Number(orders[0]!.n)).toBe(await prisma.order.count({ where: { tenantId: st.tenantId } }));
    const branches = await asOwner<{ n: bigint }>(`SELECT count(*)::bigint AS n FROM "Branch"`);
    expect(Number(branches[0]!.n)).toBe(1);
    await expect(asOwner(`SELECT "pinHash" FROM "Staff"`)).rejects.toThrow(/permission denied/);
    await expect(asOwner(`SELECT * FROM "GatewayCredential"`)).rejects.toThrow(/permission denied/);
  });
});
