import type { Prisma } from "@prisma/client";
import { Dec } from "@/domain/money/decimal";

/** Derived ONLY from a verified device token — never from request bodies. */
export interface TerminalContext {
  tenantId: string;
  branchId: string;
  terminalId: string;
  ip?: string | null;
}

/** Terminal + verified staff PIN session. Permissions are re-read from DB per request. */
export interface StaffContext extends TerminalContext {
  staffId: string;
  permissions: readonly string[];
}

/** Back-office (Supabase Auth) context: not bound to a terminal. */
export interface BackOfficeContext {
  tenantId: string;
  staffId: string;
  permissions: readonly string[];
  branchId?: string | null;
  terminalId?: string | null;
  ip?: string | null;
}

export type ActorContext = StaffContext | BackOfficeContext;

/** Manager PIN submitted alongside a restricted action. */
export interface OverrideInput {
  managerStaffId: string;
  pin: string;
}

/** Prisma Decimal -> project Dec (exact, via string). */
export function dec(value: Prisma.Decimal | string | null | undefined): Dec {
  return new Dec(value === null || value === undefined ? "0" : value.toString());
}

export function money(value: Dec): string {
  return value.toFixed(2);
}
