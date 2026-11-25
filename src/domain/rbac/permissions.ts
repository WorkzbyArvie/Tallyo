/**
 * Permission keys. Roles store a subset as `Role.permissions: string[]`.
 * Server code ALWAYS checks a permission, never a role name.
 */
export const PERMISSIONS = [
  "order.create",
  "order.park",
  "order.void", // restricted: manager override for cashiers
  "order.discount.line",
  "order.discount.order",
  "order.discount.scpwd",
  "order.price_override", // restricted
  "payment.cash",
  "payment.manual",
  "payment.gateway",
  "refund.create", // restricted
  "drawer.no_sale", // restricted
  "shift.open",
  "shift.close",
  "shift.cash_movement",
  "shift.x_reading",
  "shift.z_reading",
  "shift.view_expected_cash",
  "stock.view",
  "stock.adjust", // restricted
  "stock.transfer",
  "stock.receive",
  "catalog.manage",
  "staff.manage",
  "attendance.self",
  "attendance.manage",
  "reports.view",
  "audit.view",
  "settings.manage",
  "modules.manage",
  "gateway.manage",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL_PERMS: readonly Permission[] = PERMISSIONS;

const MANAGER: readonly Permission[] = PERMISSIONS.filter(
  (p) => !["settings.manage", "modules.manage", "gateway.manage", "staff.manage"].includes(p),
);

const CASHIER: readonly Permission[] = [
  "order.create",
  "order.park",
  "order.discount.line",
  "order.discount.scpwd",
  "payment.cash",
  "payment.manual",
  "payment.gateway",
  "shift.open",
  "shift.close",
  "shift.cash_movement",
  "shift.x_reading",
  "stock.view",
  "attendance.self",
];

export const SYSTEM_ROLES: Record<"OWNER" | "MANAGER" | "CASHIER", readonly Permission[]> = {
  OWNER: ALL_PERMS,
  MANAGER,
  CASHIER,
};

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}

export function hasPermission(granted: readonly string[], needed: Permission): boolean {
  return granted.includes(needed);
}
