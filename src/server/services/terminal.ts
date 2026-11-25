import "server-only";
import { MODULES, type ModuleKey } from "@/domain/modules/catalog";
import type { TerminalContext } from "../context";
import { prisma } from "../db";
import { toJsonSafe } from "../idempotency";
import { enabledModules } from "./modules";

/**
 * Everything the register needs to render and price carts locally (also cached in
 * IndexedDB for offline use in Phase 5). No secrets, no PIN hashes, no cost prices.
 */
export async function getBootstrap(ctx: TerminalContext) {
  const [tenant, branch, terminal, settings, modules, staff, categories, products, shift] = await Promise.all([
    prisma.tenant.findUniqueOrThrow({ where: { id: ctx.tenantId }, select: { name: true, tin: true, vatRegistered: true } }),
    prisma.branch.findUniqueOrThrow({ where: { id: ctx.branchId }, select: { id: true, name: true, address: true } }),
    prisma.terminal.findUniqueOrThrow({ where: { id: ctx.terminalId }, select: { id: true, name: true, code: true } }),
    prisma.tenantSettings.findUniqueOrThrow({
      where: { tenantId: ctx.tenantId },
      select: { currency: true, priceMode: true, vatRate: true, scPwdDiscountRate: true, idleLockSeconds: true, requireClockInForRegister: true, blindCloseRequired: true, receiptHeader: true, receiptFooter: true, posLayout: true },
    }),
    enabledModules(prisma, ctx.tenantId),
    prisma.staff.findMany({
      where: { tenantId: ctx.tenantId, status: "ACTIVE", pinHash: { not: null }, branches: { some: { branchId: ctx.branchId } } },
      select: { id: true, displayName: true, role: { select: { name: true } } },
      orderBy: { displayName: "asc" },
    }),
    prisma.category.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, select: { id: true, name: true, sortOrder: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    prisma.product.findMany({
      where: { tenantId: ctx.tenantId, isActive: true, isSellable: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        categoryId: true,
        sku: true,
        barcode: true,
        name: true,
        price: true,
        taxType: true,
        scPwdEligible: true,
        requiresSerial: true,
        imageUrl: true,
        modifierGroups: {
          orderBy: { sortOrder: "asc" },
          select: {
            modifierGroup: {
              select: { id: true, name: true, minSelect: true, maxSelect: true, isActive: true, modifiers: { where: { isActive: true }, orderBy: { sortOrder: "asc" }, select: { id: true, name: true, priceDelta: true } } },
            },
          },
        },
      },
    }),
    prisma.shift.findFirst({ where: { terminalId: ctx.terminalId, status: "OPEN" }, select: { id: true, openedAt: true, openingFloat: true, openedBy: { select: { displayName: true } } } }),
  ]);

  const enabled = [...modules] as ModuleKey[];
  return toJsonSafe({
    tenant,
    branch,
    terminal,
    settings,
    modules: enabled,
    moduleLabels: Object.fromEntries(enabled.map((k) => [k, MODULES[k].label])),
    staff: staff.map((s) => ({ id: s.id, displayName: s.displayName, role: s.role.name })),
    categories,
    products: products.map(({ modifierGroups, ...p }) => ({
      ...p,
      modifierGroups: modifierGroups.map((g) => g.modifierGroup).filter((g) => g.isActive),
    })),
    shift,
  });
}
