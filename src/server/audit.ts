import "server-only";
import type { ActivityAction, Prisma } from "@prisma/client";
import type { Db } from "./db";

export interface AuditEntry {
  tenantId: string;
  actionType: ActivityAction;
  entityType: string;
  entityId?: string | null;
  branchId?: string | null;
  terminalId?: string | null;
  shiftId?: string | null;
  actorStaffId?: string | null;
  approverStaffId?: string | null;
  metadata?: Prisma.InputJsonValue;
  ipAddress?: string | null;
}

/**
 * Append a dual-attribution audit row. Call with the SAME transaction client as the
 * business mutation so the log commits (or rolls back) atomically with it.
 */
export async function logActivity(db: Db, e: AuditEntry): Promise<void> {
  await db.staffActivityLog.create({
    data: {
      tenantId: e.tenantId,
      actionType: e.actionType,
      entityType: e.entityType,
      entityId: e.entityId ?? null,
      branchId: e.branchId ?? null,
      terminalId: e.terminalId ?? null,
      shiftId: e.shiftId ?? null,
      actorStaffId: e.actorStaffId ?? null,
      approverStaffId: e.approverStaffId ?? null,
      metadata: e.metadata ?? {},
      ipAddress: e.ipAddress ?? null,
    },
  });
}

/** Convenience: fill tenant/branch/terminal/actor from a context object. */
export function auditFrom(ctx: {
  tenantId: string;
  branchId?: string | null;
  terminalId?: string | null;
  staffId?: string | null;
  ip?: string | null;
}) {
  return {
    tenantId: ctx.tenantId,
    branchId: ctx.branchId ?? null,
    terminalId: ctx.terminalId ?? null,
    actorStaffId: ctx.staffId ?? null,
    ipAddress: ctx.ip ?? null,
  };
}
