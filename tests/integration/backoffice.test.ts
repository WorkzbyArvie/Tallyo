import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BackOfficeContext, StaffContext } from "@/server/context";
import { createTestDb } from "../support/testdb";

/**
 * Phase 4 back-office services on real Postgres (PGlite), plus the register-side
 * order history / refund breakdown / Z reading they rely on.
 */
let prisma: PrismaClient;
let S: {
  onboarding: typeof import("@/server/services/onboarding");
  auth: typeof import("@/server/services/auth");
  bo: typeof import("@/server/services/backoffice");
  stock: typeof import("@/server/services/stock");
  orders: typeof import("@/server/services/orders");
  shifts: typeof import("@/server/services/shifts");
  errors: typeof import("@/server/errors");
};

const st = {} as { tenantId: string; branchId: string; owner: BackOfficeContext; manager: BackOfficeContext; register: StaffContext; productId: string; orderId: string; receipt: string };

async function expectAppError(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toMatchObject({ code });
}

beforeAll(async () => {
  ({ prisma } = await createTestDb());
  S = {
    onboarding: await import("@/server/services/onboarding"),
    auth: await import("@/server/services/auth"),
    bo: await import("@/server/services/backoffice"),
    stock: await import("@/server/services/stock"),
    orders: await import("@/server/services/orders"),
    shifts: await import("@/server/services/shifts"),
    errors: await import("@/server/errors"),
  };
  const r = await S.onboarding.provisionTenant({
    businessName: "Back Office Test",
    slug: "bo-test",
    preset: "RETAIL_CONVENIENCE",
    plan: "GROWTH",
    owner: { authUserId: "00000000-0000-4000-8000-0000000000aa", displayName: "Owner", email: "owner@bo.test", pin: "246810" },
    branch: { name: "Main", code: "MAIN" },
  });
  st.tenantId = r.tenantId;
  st.branchId = r.branchId;
  st.owner = await S.auth.resolveBackOfficeContext("00000000-0000-4000-8000-0000000000aa");
}, 60_000);

afterAll(async () => {
  await prisma?.$disconnect();
});

describe("back office", () => {
  it("creates staff, and blocks privilege escalation and self-demotion", async () => {
    const roles = await prisma.role.findMany({ where: { tenantId: st.tenantId } });
    const role = (n: string) => roles.find((x) => x.name === n)!.id;

    const mgr = await S.bo.createStaff(st.owner, { displayName: "Mia", employeeCode: "M1", roleId: role("MANAGER"), pin: "8642", branchIds: [st.branchId] });
    await prisma.staff.update({ where: { id: mgr.id }, data: { authUserId: "00000000-0000-4000-8000-0000000000bb" } });
    st.manager = await S.auth.resolveBackOfficeContext("00000000-0000-4000-8000-0000000000bb");

    // Managers lack staff.manage entirely.
    await expectAppError(S.bo.createStaff(st.manager, { displayName: "X", employeeCode: "X1", roleId: role("CASHIER"), pin: "1111", branchIds: [st.branchId] }), "FORBIDDEN");
    // Even with staff.manage, nobody can grant more than they hold.
    const limited = { ...st.owner, permissions: st.owner.permissions.filter((p) => p !== "gateway.manage") };
    await expectAppError(S.bo.createStaff(limited, { displayName: "Y", employeeCode: "Y1", roleId: role("OWNER"), pin: "1111", branchIds: [st.branchId] }), "FORBIDDEN");
    // Duplicate employee code -> 409, not a crash.
    await expectAppError(S.bo.createStaff(st.owner, { displayName: "Dup", employeeCode: "M1", roleId: role("CASHIER"), pin: "1111", branchIds: [st.branchId] }), "CONFLICT");
    // Owner cannot suspend themselves.
    await expectAppError(S.bo.updateStaff(st.owner, st.owner.staffId, { status: "SUSPENDED" }), "FORBIDDEN");

    // Suspension applies at once: the manager's back-office session no longer resolves.
    await S.bo.updateStaff(st.owner, mgr.id, { status: "SUSPENDED" });
    await expectAppError(S.auth.resolveBackOfficeContext("00000000-0000-4000-8000-0000000000bb"), "FORBIDDEN");
    await S.bo.updateStaff(st.owner, mgr.id, { status: "ACTIVE", pin: "9753" });

    const log = await prisma.staffActivityLog.findFirst({ where: { tenantId: st.tenantId, actionType: "STAFF_UPDATED" }, orderBy: { createdAt: "desc" } });
    expect(JSON.stringify(log!.metadata)).not.toContain("9753"); // PIN never logged
  });

  it("adjusts stock from the back office (no terminal) through the ledger, idempotently", async () => {
    const pc = await prisma.unitOfMeasure.findFirstOrThrow({ where: { tenantId: st.tenantId, code: "pc" } });
    const p = await prisma.product.create({ data: { tenantId: st.tenantId, baseUnitId: pc.id, sku: "MUG", name: "Mug", price: "250.00" } });
    st.productId = p.id;
    const key = randomUUID();
    const input = { idempotencyKey: key, productId: p.id, type: "RESTOCK" as const, quantity: "10", reasonCode: "DELIVERY" };
    await S.stock.adjustStock({ ...st.owner, branchId: st.branchId, terminalId: null }, input);
    await S.stock.adjustStock({ ...st.owner, branchId: st.branchId, terminalId: null }, input); // replay
    const overview = await S.bo.stockOverview(st.owner, st.branchId);
    expect(overview.find((x) => x.id === p.id)!.quantity).toBe("10");
    const ledger = await S.bo.stockLedger(st.owner, { branchId: st.branchId, productId: p.id });
    expect(ledger).toHaveLength(1);

    await S.bo.setReorderPoint(st.owner, { branchId: st.branchId, productId: p.id, reorderPoint: "12" });
    expect((await S.bo.stockOverview(st.owner, st.branchId)).find((x) => x.id === p.id)!.low).toBe(true);
  });

  it("sells at a paired register, then reports it in the back office", async () => {
    const { deviceToken } = await S.auth.pairTerminal(st.owner, { branchId: st.branchId, name: "Front", code: "f1" });
    await expectAppError(S.auth.pairTerminal(st.owner, { branchId: st.branchId, name: "Dup", code: "F1" }), "CONFLICT");
    const t = await S.auth.authenticateTerminal(deviceToken);
    st.register = { ...t, staffId: st.owner.staffId, permissions: st.owner.permissions };

    const shift = await S.shifts.openShift(st.register, { idempotencyKey: randomUUID(), openingFloat: "1000.00" });
    const order = await S.orders.createOrder(st.register, { idempotencyKey: randomUUID(), cart: { orderType: "RETAIL", lines: [{ productId: st.productId, quantity: "2" }] } });
    const paid = await S.orders.addCashPayment(st.register, { orderId: order.id, idempotencyKey: randomUUID(), tendered: "1000.00" });
    expect(paid.order.status).toBe("COMPLETED");
    st.orderId = order.id;
    st.receipt = String(paid.order.receiptNumber);

    const day = S.bo.parseDay(null);
    const dash = await S.bo.dashboard(st.owner, day);
    expect(dash.transactions).toBe(1);
    expect(dash.sales).toBe("500.00");
    expect(dash.byMethod.CASH).toBe("500.00");
    expect(dash.topProducts[0]).toMatchObject({ name: "Mug", sales: "500.00" });

    const list = await S.bo.listOrders(st.owner, { day, q: st.receipt });
    expect(list.map((o) => o.id)).toContain(order.id);
    const detail = await S.bo.orderDetail(st.owner, order.id);
    expect(detail.lines).toHaveLength(1);
    expect(detail.payments[0]).not.toHaveProperty("providerIntentId");

    // Register order history finds it by receipt number.
    const history = await S.orders.listOrderHistory(st.register, st.receipt);
    expect(history[0]!.id).toBe(order.id);
    expect(() => JSON.stringify(history)).not.toThrow(); // route returns it as JSON

    // Refund reports how the money goes back.
    const line = detail.lines[0]!;
    const refund = await S.orders.refundOrder(st.register, { orderId: order.id, idempotencyKey: randomUUID(), lines: [{ orderLineId: line.id, quantity: "1" }], reason: "chipped", restock: false }, { gatewayFor: async () => { throw new Error("no gateway"); } });
    expect(refund.amount).toBe("250.00");
    expect(refund.tenders).toEqual([{ method: "CASH", amount: "250.00", status: "COMPLETED" }]);
    expect((await S.bo.dashboard(st.owner, day)).netSales).toBe("250.00");

    // Z reading only after the shift is closed; activity log shows it.
    await expectAppError(S.shifts.generateZReading(st.register), "INVALID_STATE");
    await S.shifts.closeShift(st.register, { shiftId: shift.shiftId, countedCash: "1250.00" });
    const z = await S.shifts.generateZReading(st.register);
    expect(z.zCounter).toBe(1);
    const readings = await S.bo.listReadings(st.owner);
    expect(readings.find((r) => r.type === "Z")?.zCounter).toBe(1);
    const activity = await S.bo.listActivity(st.owner, { group: "Cash & shifts" });
    expect(activity.map((a) => a.actionType)).toEqual(expect.arrayContaining(["SHIFT_OPENED", "SHIFT_CLOSED", "Z_READING"]));
  });

  it("enforces permissions on every read", async () => {
    const cashierPerms = { ...st.owner, permissions: ["order.create", "stock.view"] };
    await expectAppError(S.bo.dashboard(cashierPerms, S.bo.parseDay(null)), "FORBIDDEN");
    await expectAppError(S.bo.listStaff(cashierPerms), "FORBIDDEN");
    await expectAppError(S.bo.getSettings(cashierPerms), "FORBIDDEN");
    await expectAppError(S.bo.listActivity(cashierPerms, {}), "FORBIDDEN");
  });

  it("never returns gateway secrets from settings", async () => {
    const s = await S.bo.getSettings(st.owner);
    expect(JSON.stringify(s)).not.toMatch(/encrypted|ciphertext|wrappedKey|secret/i);
  });
});
