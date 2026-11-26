import "server-only";
import type { ActivityAction, OrderStatus, Prisma, StaffStatus } from "@prisma/client";
import { Dec, ZERO } from "@/domain/money/decimal";
import { hasPermission, type Permission } from "@/domain/rbac/permissions";
import { auditFrom, logActivity } from "../audit";
import { dec, money, type BackOfficeContext } from "../context";
import { prisma } from "../db";
import { env } from "../env";
import { AppError } from "../errors";
import { serialize } from "../idempotency";
import { assertValidPinFormat, hashPin } from "../security/crypto";
import { requirePermission } from "./auth";

/**
 * Back-office reads and admin mutations. Every query is scoped by ctx.tenantId (taken
 * from the verified session, never from the request) and guarded by a permission.
 */

const manilaDayStart = (d = new Date()) => {
  // Asia/Manila is UTC+8 with no DST.
  const local = new Date(d.getTime() + 8 * 3600_000);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - 8 * 3600_000);
};

export function parseDay(value: string | undefined | null): Date {
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T00:00:00+08:00`);
  return manilaDayStart();
}

export function dayString(d: Date): string {
  return new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export async function dashboard(ctx: BackOfficeContext, day: Date) {
  requirePermission(ctx, "reports.view");
  const from = day;
  const to = new Date(day.getTime() + 24 * 3600_000);
  const sold = { tenantId: ctx.tenantId, completedAt: { gte: from, lt: to }, status: { in: ["COMPLETED", "PARTIALLY_REFUNDED", "REFUNDED"] as OrderStatus[] } };

  const [agg, payments, refunds, voids, top, low, failedRefunds, openShifts] = await Promise.all([
    prisma.order.aggregate({ where: sold, _sum: { totalAmount: true, vatAmount: true, discountTotal: true, scPwdDiscountTotal: true }, _count: true }),
    prisma.orderPayment.groupBy({ by: ["method"], where: { tenantId: ctx.tenantId, capturedAt: { gte: from, lt: to }, status: { in: ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] } }, _sum: { amountApplied: true } }),
    prisma.refund.aggregate({ where: { tenantId: ctx.tenantId, createdAt: { gte: from, lt: to }, status: { not: "FAILED" } }, _sum: { amount: true }, _count: true }),
    prisma.order.aggregate({ where: { tenantId: ctx.tenantId, voidedAt: { gte: from, lt: to } }, _sum: { totalAmount: true }, _count: true }),
    prisma.orderLineItem.groupBy({
      by: ["productName"],
      where: { order: sold },
      _sum: { quantity: true, lineTotal: true },
      orderBy: { _sum: { lineTotal: "desc" } },
      take: 8,
    }),
    prisma.stockLevel.findMany({
      where: { tenantId: ctx.tenantId, reorderPoint: { not: null } },
      select: { quantity: true, reorderPoint: true, product: { select: { name: true, baseUnit: { select: { code: true } } } }, branch: { select: { name: true } } },
      take: 500,
    }),
    hasPermission(ctx.permissions, "refund.create") ? failedGatewayRefundRows(ctx.tenantId) : Promise.resolve([]),
    prisma.shift.findMany({ where: { tenantId: ctx.tenantId, status: "OPEN" }, select: { id: true, openedAt: true, terminal: { select: { name: true } }, openedBy: { select: { displayName: true } } } }),
  ]);

  const gross = dec(agg._sum.totalAmount);
  const refunded = dec(refunds._sum.amount);
  return serialize({
    day: dayString(day),
    transactions: agg._count,
    sales: money(gross),
    refunds: money(refunded),
    refundCount: refunds._count,
    netSales: money(gross.minus(refunded)),
    averageTicket: agg._count ? money(gross.div(agg._count)) : "0.00",
    vat: money(dec(agg._sum.vatAmount)),
    discounts: money(dec(agg._sum.discountTotal)),
    scPwdDiscounts: money(dec(agg._sum.scPwdDiscountTotal)),
    voids: { count: voids._count, amount: money(dec(voids._sum.totalAmount)) },
    byMethod: Object.fromEntries(payments.map((p) => [p.method, money(dec(p._sum.amountApplied))])),
    topProducts: top.map((t) => ({ name: t.productName, quantity: dec(t._sum.quantity).toString(), sales: money(dec(t._sum.lineTotal)) })),
    lowStock: low
      .filter((l) => dec(l.quantity).lessThanOrEqualTo(dec(l.reorderPoint)))
      .map((l) => ({ product: l.product.name, branch: l.branch.name, quantity: dec(l.quantity).toString(), reorderPoint: dec(l.reorderPoint).toString(), unit: l.product.baseUnit.code })),
    failedRefunds,
    openShifts,
  });
}

async function failedGatewayRefundRows(tenantId: string) {
  return prisma.refundTender.findMany({
    where: { status: "FAILED", method: "GATEWAY", refund: { tenantId } },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { id: true, amount: true, createdAt: true, refund: { select: { refundNumber: true, reason: true, order: { select: { id: true, orderNumber: true } } } } },
  });
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

const ORDER_STATUSES: OrderStatus[] = ["OPEN", "PARKED", "PARTIALLY_PAID", "COMPLETED", "VOIDED", "PARTIALLY_REFUNDED", "REFUNDED"];

export async function listOrders(ctx: BackOfficeContext, f: { day: Date; status?: string | null; q?: string | null }) {
  requirePermission(ctx, "reports.view");
  const where: Prisma.OrderWhereInput = { tenantId: ctx.tenantId, createdAt: { gte: f.day, lt: new Date(f.day.getTime() + 24 * 3600_000) } };
  if (f.status && (ORDER_STATUSES as string[]).includes(f.status)) where.status = f.status as OrderStatus;
  const q = f.q?.trim();
  if (q) {
    where.createdAt = undefined; // a search spans all days
    where.OR = [{ orderNumber: { contains: q, mode: "insensitive" } }, ...(/^\d{1,15}$/.test(q) ? [{ receiptNumber: BigInt(q) }] : [])];
  }
  const rows = await prisma.order.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 300,
    select: {
      id: true,
      orderNumber: true,
      receiptNumber: true,
      status: true,
      orderType: true,
      totalAmount: true,
      amountRefunded: true,
      createdAt: true,
      completedAt: true,
      terminal: { select: { name: true } },
      createdBy: { select: { displayName: true } },
    },
  });
  return serialize(rows);
}

export async function orderDetail(ctx: BackOfficeContext, orderId: string) {
  requirePermission(ctx, "reports.view");
  const o = await prisma.order.findFirst({
    where: { id: orderId, tenantId: ctx.tenantId },
    include: {
      lines: { orderBy: { lineNo: "asc" }, include: { modifiers: true } },
      discounts: true,
      payments: { orderBy: { createdAt: "asc" }, include: { receivedBy: { select: { displayName: true } } } },
      refunds: { orderBy: { createdAt: "asc" }, include: { tenders: true, lines: true, createdBy: { select: { displayName: true } }, approvedBy: { select: { displayName: true } } } },
      terminal: { select: { name: true, code: true } },
      branch: { select: { name: true } },
      createdBy: { select: { displayName: true } },
      voidedBy: { select: { displayName: true } },
      voidApprovedBy: { select: { displayName: true } },
    },
  });
  if (!o) throw new AppError("NOT_FOUND", "Order not found");
  // Payment gateway internals (provider ids, raw payloads) are not shown.
  const payments = o.payments.map(({ providerIntentId: _i, providerPaymentId: _p, qrPayload: _q, checkoutUrl: _c, ...p }) => p);
  return serialize({ ...o, payments });
}

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------

export async function stockOverview(ctx: BackOfficeContext, branchId: string) {
  requirePermission(ctx, "stock.view");
  const [products, levels] = await Promise.all([
    prisma.product.findMany({
      where: { tenantId: ctx.tenantId, trackStock: true, isActive: true },
      orderBy: [{ isSellable: "asc" }, { name: "asc" }],
      select: { id: true, name: true, sku: true, isSellable: true, isRecipe: true, baseUnit: { select: { code: true } } },
    }),
    prisma.stockLevel.findMany({ where: { tenantId: ctx.tenantId, branchId }, select: { productId: true, quantity: true, reorderPoint: true, updatedAt: true } }),
  ]);
  const byProduct = new Map(levels.map((l) => [l.productId, l]));
  return serialize(
    products
      // Recipe items are made to order: their stock lives in the ingredients.
      .filter((p) => !p.isRecipe)
      .map((p) => {
        const l = byProduct.get(p.id);
        const qty = dec(l?.quantity);
        return {
          ...p,
          unit: p.baseUnit.code,
          quantity: qty.toString(),
          reorderPoint: l?.reorderPoint ? dec(l.reorderPoint).toString() : null,
          low: l?.reorderPoint ? qty.lessThanOrEqualTo(dec(l.reorderPoint)) : false,
          updatedAt: l?.updatedAt ?? null,
        };
      }),
  );
}

export async function stockLedger(ctx: BackOfficeContext, f: { branchId: string; productId?: string | null }) {
  requirePermission(ctx, "stock.view");
  return serialize(
    await prisma.stockLedgerEntry.findMany({
      where: { tenantId: ctx.tenantId, branchId: f.branchId, ...(f.productId ? { productId: f.productId } : {}) },
      orderBy: { createdAt: "desc" },
      take: 300,
      select: {
        id: true,
        createdAt: true,
        movementType: true,
        quantityDelta: true,
        balanceAfter: true,
        reasonCode: true,
        note: true,
        orderId: true,
        product: { select: { name: true, baseUnit: { select: { code: true } } } },
        createdBy: { select: { displayName: true } },
        approvedBy: { select: { displayName: true } },
      },
    }),
  );
}

export async function setReorderPoint(ctx: BackOfficeContext, input: { branchId: string; productId: string; reorderPoint: string | null }) {
  requirePermission(ctx, "stock.adjust");
  await assertBranch(ctx, input.branchId);
  const product = await prisma.product.findFirst({ where: { id: input.productId, tenantId: ctx.tenantId }, select: { id: true } });
  if (!product) throw new AppError("NOT_FOUND", "Product not found");
  await prisma.stockLevel.upsert({
    where: { branchId_productId: { branchId: input.branchId, productId: product.id } },
    create: { tenantId: ctx.tenantId, branchId: input.branchId, productId: product.id, quantity: "0", reorderPoint: input.reorderPoint },
    update: { reorderPoint: input.reorderPoint },
  });
}

export async function assertBranch(ctx: BackOfficeContext, branchId: string) {
  const b = await prisma.branch.findFirst({ where: { id: branchId, tenantId: ctx.tenantId, isActive: true }, select: { id: true } });
  if (!b) throw new AppError("NOT_FOUND", "Branch not found");
}

export async function listBranches(ctx: BackOfficeContext) {
  return prisma.branch.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, code: true } });
}

// ---------------------------------------------------------------------------
// Readings, attendance, activity
// ---------------------------------------------------------------------------

export async function listReadings(ctx: BackOfficeContext) {
  requirePermission(ctx, "reports.view");
  return serialize(
    await prisma.shiftReading.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: { terminal: { select: { name: true, code: true } }, generatedBy: { select: { displayName: true } } },
    }),
  );
}

export async function listShifts(ctx: BackOfficeContext) {
  requirePermission(ctx, "reports.view");
  const canSeeCash = hasPermission(ctx.permissions, "shift.view_expected_cash");
  const rows = await prisma.shift.findMany({
    where: { tenantId: ctx.tenantId },
    orderBy: { openedAt: "desc" },
    take: 100,
    include: { terminal: { select: { name: true } }, openedBy: { select: { displayName: true } }, closedBy: { select: { displayName: true } } },
  });
  return serialize(rows.map((s) => (canSeeCash ? s : { ...s, expectedCash: null, variance: null })));
}

export async function listAttendance(ctx: BackOfficeContext, f: { from: Date; to: Date; staffId?: string | null }) {
  requirePermission(ctx, "attendance.manage");
  return serialize(
    await prisma.staffAttendance.findMany({
      where: { tenantId: ctx.tenantId, clockInAt: { gte: f.from, lt: f.to }, ...(f.staffId ? { staffId: f.staffId } : {}) },
      orderBy: { clockInAt: "desc" },
      take: 500,
      include: { staff: { select: { displayName: true, employeeCode: true } }, branch: { select: { name: true } } },
    }),
  );
}

export const ACTIVITY_GROUPS: Record<string, ActivityAction[]> = {
  "Sign-in": ["AUTH_TERMINAL_PAIRED", "AUTH_PIN_LOGIN", "AUTH_PIN_FAILED", "AUTH_PIN_LOCKED", "AUTH_LOGOUT", "AUTH_IDLE_LOCK"],
  "Cash & shifts": ["SHIFT_OPENED", "SHIFT_CLOSED", "CASH_IN", "CASH_OUT", "NO_SALE_DRAWER_OPEN", "X_READING", "Z_READING"],
  "Sales": ["ORDER_CREATED", "ORDER_PARKED", "ORDER_COMPLETED", "PAYMENT_CAPTURED", "PAYMENT_FAILED"],
  "Voids, refunds & overrides": ["ORDER_VOIDED", "ORDER_REFUNDED_PARTIAL", "ORDER_REFUNDED_FULL", "PRICE_OVERRIDE", "DISCOUNT_APPLIED"],
  "Stock": ["STOCK_ADJUSTED", "STOCK_TRANSFERRED"],
  "Attendance": ["ATTENDANCE_CLOCK_IN", "ATTENDANCE_CLOCK_OUT", "ATTENDANCE_BREAK_START", "ATTENDANCE_BREAK_END"],
  "Admin": ["MODULE_ENABLED", "MODULE_DISABLED", "STAFF_CREATED", "STAFF_UPDATED", "SETTINGS_UPDATED", "GATEWAY_CREDENTIAL_UPDATED"],
};

export async function listActivity(ctx: BackOfficeContext, f: { group?: string | null; staffId?: string | null; day?: Date | null }) {
  requirePermission(ctx, "audit.view");
  const actions = f.group ? ACTIVITY_GROUPS[f.group] : undefined;
  return serialize(
    await prisma.staffActivityLog.findMany({
      where: {
        tenantId: ctx.tenantId,
        ...(actions ? { actionType: { in: actions } } : {}),
        ...(f.staffId ? { OR: [{ actorStaffId: f.staffId }, { approverStaffId: f.staffId }] } : {}),
        ...(f.day ? { createdAt: { gte: f.day, lt: new Date(f.day.getTime() + 24 * 3600_000) } } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 400,
      include: { actor: { select: { displayName: true } }, approver: { select: { displayName: true } }, terminal: { select: { name: true } } },
    }),
  );
}

// ---------------------------------------------------------------------------
// Terminals
// ---------------------------------------------------------------------------

export async function listTerminals(ctx: BackOfficeContext) {
  requirePermission(ctx, "settings.manage");
  return serialize(
    await prisma.terminal.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: [{ status: "asc" }, { name: "asc" }],
      select: { id: true, name: true, code: true, status: true, lastSeenAt: true, lastReceiptNumber: true, lastZCounter: true, grandTotalAccumulated: true, createdAt: true, branch: { select: { name: true } } },
    }),
  );
}

// ---------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------

export async function listStaff(ctx: BackOfficeContext) {
  requirePermission(ctx, "staff.manage");
  const [staff, roles, branches] = await Promise.all([
    prisma.staff.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: [{ status: "asc" }, { displayName: "asc" }],
      select: {
        id: true,
        employeeCode: true,
        displayName: true,
        email: true,
        status: true,
        authUserId: true,
        pinLockedUntil: true,
        pinHash: true,
        role: { select: { id: true, name: true } },
        branches: { select: { branchId: true } },
      },
    }),
    prisma.role.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    listBranches(ctx),
  ]);
  return serialize({
    staff: staff.map(({ pinHash, branches: b, ...s }) => ({ ...s, hasPin: !!pinHash, branchIds: b.map((x) => x.branchId), backOffice: !!s.authUserId })),
    roles,
    branches,
  });
}

async function assertRoleAndBranches(ctx: BackOfficeContext, roleId: string | undefined, branchIds: string[] | undefined) {
  if (roleId) {
    const role = await prisma.role.findFirst({ where: { id: roleId, tenantId: ctx.tenantId }, select: { id: true, permissions: true } });
    if (!role) throw new AppError("NOT_FOUND", "Role not found");
    // Nobody can hand out permissions they do not hold themselves.
    const extra = role.permissions.filter((p) => !hasPermission(ctx.permissions, p as Permission));
    if (extra.length) throw new AppError("FORBIDDEN", "You cannot assign a role with more access than your own");
  }
  if (branchIds) {
    if (!branchIds.length) throw new AppError("BAD_REQUEST", "Assign at least one branch");
    const n = await prisma.branch.count({ where: { tenantId: ctx.tenantId, id: { in: branchIds } } });
    if (n !== new Set(branchIds).size) throw new AppError("NOT_FOUND", "Branch not found");
  }
}

export async function createStaff(ctx: BackOfficeContext, input: { displayName: string; employeeCode: string; roleId: string; pin: string; branchIds: string[]; email?: string | null }) {
  requirePermission(ctx, "staff.manage");
  assertValidPinFormat(input.pin);
  await assertRoleAndBranches(ctx, input.roleId, input.branchIds);
  const pinHash = await hashPin(input.pin, env.pinPepper);
  try {
    return await prisma.$transaction(async (tx) => {
      const s = await tx.staff.create({
        data: {
          tenantId: ctx.tenantId,
          roleId: input.roleId,
          displayName: input.displayName.trim(),
          employeeCode: input.employeeCode.trim(),
          email: input.email?.trim() || null,
          pinHash,
          branches: { create: [...new Set(input.branchIds)].map((branchId) => ({ branchId })) },
        },
        select: { id: true },
      });
      await logActivity(tx, { ...auditFrom(ctx), actionType: "STAFF_CREATED", entityType: "Staff", entityId: s.id, metadata: { displayName: input.displayName.trim(), roleId: input.roleId } });
      return s;
    });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") throw new AppError("CONFLICT", "That employee code is already used");
    throw e;
  }
}

export async function updateStaff(
  ctx: BackOfficeContext,
  staffId: string,
  input: { displayName?: string; roleId?: string; status?: StaffStatus; pin?: string; branchIds?: string[]; unlockPin?: boolean },
) {
  requirePermission(ctx, "staff.manage");
  const target = await prisma.staff.findFirst({ where: { id: staffId, tenantId: ctx.tenantId }, select: { id: true, role: { select: { permissions: true } } } });
  if (!target) throw new AppError("NOT_FOUND", "Staff not found");
  if (staffId === ctx.staffId && (input.roleId || (input.status && input.status !== "ACTIVE"))) {
    throw new AppError("FORBIDDEN", "You cannot change your own role or suspend yourself");
  }
  if (target.role.permissions.some((p) => !hasPermission(ctx.permissions, p as Permission))) {
    throw new AppError("FORBIDDEN", "You cannot edit someone with more access than you");
  }
  await assertRoleAndBranches(ctx, input.roleId, input.branchIds);
  if (input.pin) assertValidPinFormat(input.pin);
  const pinHash = input.pin ? await hashPin(input.pin, env.pinPepper) : undefined;

  await prisma.$transaction(async (tx) => {
    await tx.staff.update({
      where: { id: staffId },
      data: {
        ...(input.displayName ? { displayName: input.displayName.trim() } : {}),
        ...(input.roleId ? { roleId: input.roleId } : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(pinHash ? { pinHash, pinFailedCount: 0, pinLockedUntil: null } : {}),
        ...(input.unlockPin ? { pinFailedCount: 0, pinLockedUntil: null } : {}),
      },
    });
    if (input.branchIds) {
      await tx.staffBranch.deleteMany({ where: { staffId } });
      await tx.staffBranch.createMany({ data: [...new Set(input.branchIds)].map((branchId) => ({ staffId, branchId })) });
    }
    await logActivity(tx, {
      ...auditFrom(ctx),
      actionType: "STAFF_UPDATED",
      entityType: "Staff",
      entityId: staffId,
      // Never log the PIN itself.
      metadata: { fields: Object.keys(input).filter((k) => k !== "pin"), pinChanged: !!input.pin },
    });
  });
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function getSettings(ctx: BackOfficeContext) {
  requirePermission(ctx, "settings.manage");
  const [tenant, settings, subscription, credentials] = await Promise.all([
    prisma.tenant.findUniqueOrThrow({ where: { id: ctx.tenantId }, select: { id: true, name: true, tin: true, vatRegistered: true, preset: true } }),
    prisma.tenantSettings.findUniqueOrThrow({ where: { tenantId: ctx.tenantId } }),
    prisma.subscription.findUnique({ where: { tenantId: ctx.tenantId }, select: { plan: true, status: true, currentPeriodEnd: true } }),
    // Only non-secret fields leave the server.
    prisma.gatewayCredential.findMany({ where: { tenantId: ctx.tenantId }, select: { provider: true, isLive: true, publicKey: true, webhookId: true, updatedAt: true } }),
  ]);
  return serialize({ tenant, settings, subscription, credentials });
}

export async function updateSettings(
  ctx: BackOfficeContext,
  input: {
    businessName?: string;
    tin?: string | null;
    receiptHeader?: string | null;
    receiptFooter?: string | null;
    idleLockSeconds?: number;
    pinMaxAttempts?: number;
    pinLockoutSeconds?: number;
    requireClockInForRegister?: boolean;
    blindCloseRequired?: boolean;
    allowNegativeStock?: boolean;
  },
) {
  requirePermission(ctx, "settings.manage");
  const { businessName, tin, ...settings } = input;
  await prisma.$transaction(async (tx) => {
    if (businessName !== undefined || tin !== undefined) {
      await tx.tenant.update({ where: { id: ctx.tenantId }, data: { ...(businessName ? { name: businessName.trim() } : {}), ...(tin !== undefined ? { tin: tin?.trim() || null } : {}) } });
    }
    await tx.tenantSettings.update({ where: { tenantId: ctx.tenantId }, data: settings });
    await logActivity(tx, { ...auditFrom(ctx), actionType: "SETTINGS_UPDATED", entityType: "TenantSettings", metadata: { fields: Object.keys(input) } });
  });
}

/** Sum helper for pages that show totals of decimal strings. */
export function sumStrings(values: (string | null | undefined)[]): string {
  return money(values.reduce<Dec>((a, v) => a.plus(new Dec(v ?? "0")), ZERO));
}

// ---------------------------------------------------------------------------
// Catalog (products + categories)
// ---------------------------------------------------------------------------

export async function listCatalog(ctx: BackOfficeContext) {
  requirePermission(ctx, "catalog.manage");
  const [products, categories, units] = await Promise.all([
    prisma.product.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
      select: {
        id: true, name: true, sku: true, barcode: true, price: true, cost: true, taxType: true, scPwdEligible: true,
        isSellable: true, trackStock: true, isRecipe: true, isActive: true, categoryId: true, baseUnitId: true,
        category: { select: { name: true } }, baseUnit: { select: { code: true } },
      },
    }),
    prisma.category.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true } }),
    prisma.unitOfMeasure.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true } }),
  ]);
  return serialize({ products, categories, units });
}

export interface ProductInput {
  name: string;
  sku: string;
  barcode?: string | null;
  price: string;
  cost?: string | null;
  categoryId?: string | null;
  baseUnitId: string;
  taxType: "VATABLE" | "VAT_EXEMPT" | "ZERO_RATED";
  scPwdEligible: boolean;
  isSellable: boolean;
  trackStock: boolean;
  isActive: boolean;
}

async function assertCatalogRefs(ctx: BackOfficeContext, input: ProductInput) {
  if (input.categoryId && !(await prisma.category.findFirst({ where: { id: input.categoryId, tenantId: ctx.tenantId }, select: { id: true } }))) throw new AppError("NOT_FOUND", "Category not found");
  if (!(await prisma.unitOfMeasure.findFirst({ where: { id: input.baseUnitId, tenantId: ctx.tenantId }, select: { id: true } }))) throw new AppError("NOT_FOUND", "Unit not found");
}

/** Price edits only affect NEW orders: completed lines keep their snapshot (immutable). */
export async function saveProduct(ctx: BackOfficeContext, input: ProductInput, productId?: string) {
  requirePermission(ctx, "catalog.manage");
  await assertCatalogRefs(ctx, input);
  const data = {
    name: input.name.trim(),
    sku: input.sku.trim().toUpperCase(),
    barcode: input.barcode?.trim() || null,
    price: input.price,
    cost: input.cost || null,
    categoryId: input.categoryId || null,
    baseUnitId: input.baseUnitId,
    taxType: input.taxType,
    scPwdEligible: input.scPwdEligible,
    isSellable: input.isSellable,
    trackStock: input.trackStock,
    isActive: input.isActive,
  };
  try {
    return await prisma.$transaction(async (tx) => {
      let id = productId;
      if (id) {
        const res = await tx.product.updateMany({ where: { id, tenantId: ctx.tenantId }, data });
        if (res.count === 0) throw new AppError("NOT_FOUND", "Product not found");
      } else {
        id = (await tx.product.create({ data: { ...data, tenantId: ctx.tenantId }, select: { id: true } })).id;
      }
      await logActivity(tx, { ...auditFrom(ctx), actionType: "SETTINGS_UPDATED", entityType: "Product", entityId: id, metadata: { catalog: productId ? "product_updated" : "product_created", name: data.name, price: data.price } });
      return { id };
    });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") throw new AppError("CONFLICT", "That SKU or barcode is already used by another product");
    throw e;
  }
}

export async function createCategory(ctx: BackOfficeContext, name: string) {
  requirePermission(ctx, "catalog.manage");
  const n = name.trim();
  const exists = await prisma.category.findFirst({ where: { tenantId: ctx.tenantId, name: { equals: n, mode: "insensitive" }, parentId: null }, select: { id: true } });
  if (exists) return exists;
  return prisma.category.create({ data: { tenantId: ctx.tenantId, name: n }, select: { id: true } });
}
