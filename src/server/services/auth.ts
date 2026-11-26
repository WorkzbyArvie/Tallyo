import "server-only";
import { hasPermission, type Permission } from "@/domain/rbac/permissions";
import { auditFrom, logActivity } from "../audit";
import type { BackOfficeContext, OverrideInput, StaffContext, TerminalContext } from "../context";
import { prisma } from "../db";
import { env } from "../env";
import { AppError } from "../errors";
import { newOpaqueToken, sha256Hex, signToken, verifyPin, verifyToken } from "../security/crypto";

const STAFF_SESSION_TTL_SECONDS = 12 * 60 * 60;

// ---------------------------------------------------------------------------
// Terminal (device) session
// ---------------------------------------------------------------------------

/** Owner pairs a device to a branch. The raw token is returned ONCE and never stored. */
export async function pairTerminal(
  ctx: BackOfficeContext,
  input: { branchId: string; name: string; code: string },
): Promise<{ terminalId: string; deviceToken: string }> {
  if (!hasPermission(ctx.permissions, "settings.manage")) throw new AppError("FORBIDDEN", "Not allowed to pair terminals");
  const branch = await prisma.branch.findFirst({ where: { id: input.branchId, tenantId: ctx.tenantId, isActive: true } });
  if (!branch) throw new AppError("NOT_FOUND", "Branch not found");

  const { token, hash } = newOpaqueToken();
  const code = input.code.trim().toUpperCase();
  if (await prisma.terminal.findFirst({ where: { tenantId: ctx.tenantId, code }, select: { id: true } })) {
    throw new AppError("CONFLICT", `A register with code ${code} already exists`);
  }
  const terminal = await prisma.$transaction(async (tx) => {
    const t = await tx.terminal.create({
      data: { tenantId: ctx.tenantId, branchId: branch.id, name: input.name.trim(), code, deviceTokenHash: hash },
    });
    await logActivity(tx, { ...auditFrom(ctx), branchId: branch.id, terminalId: t.id, actionType: "AUTH_TERMINAL_PAIRED", entityType: "Terminal", entityId: t.id });
    return t;
  });
  return { terminalId: terminal.id, deviceToken: token };
}

export async function revokeTerminal(ctx: BackOfficeContext, terminalId: string): Promise<void> {
  if (!hasPermission(ctx.permissions, "settings.manage")) throw new AppError("FORBIDDEN", "Not allowed");
  const res = await prisma.terminal.updateMany({ where: { id: terminalId, tenantId: ctx.tenantId }, data: { status: "REVOKED" } });
  if (res.count === 0) throw new AppError("NOT_FOUND", "Terminal not found");
}

/** Resolve the device token (e.g. from an httpOnly cookie) to a terminal context. */
export async function authenticateTerminal(deviceToken: string | null | undefined, ip?: string | null): Promise<TerminalContext> {
  if (!deviceToken) throw new AppError("UNAUTHENTICATED", "Terminal not paired");
  const t = await prisma.terminal.findUnique({
    where: { deviceTokenHash: sha256Hex(deviceToken) },
    select: { id: true, tenantId: true, branchId: true, status: true, lastSeenAt: true },
  });
  if (!t || t.status !== "ACTIVE") throw new AppError("UNAUTHENTICATED", "Terminal not paired or revoked");
  // Heartbeat at most once a minute to avoid a write per request.
  if (!t.lastSeenAt || Date.now() - t.lastSeenAt.getTime() > 60_000) {
    await prisma.terminal.update({ where: { id: t.id }, data: { lastSeenAt: new Date() } });
  }
  return { tenantId: t.tenantId, branchId: t.branchId, terminalId: t.id, ip: ip ?? null };
}

// ---------------------------------------------------------------------------
// Staff PIN verification with atomic lockout
// ---------------------------------------------------------------------------

interface VerifiedStaff {
  id: string;
  displayName: string;
  permissions: string[];
}

/**
 * Verifies a staff PIN on a terminal. Failure counting is a single atomic UPDATE so
 * parallel guesses cannot exceed `pinMaxAttempts`. Every outcome is audited.
 */
export async function verifyStaffPin(ctx: TerminalContext, staffId: string, pin: string, purpose: "login" | "override"): Promise<VerifiedStaff> {
  const staff = await prisma.staff.findFirst({
    where: { id: staffId, tenantId: ctx.tenantId, status: "ACTIVE", branches: { some: { branchId: ctx.branchId } } },
    select: { id: true, displayName: true, pinHash: true, pinLockedUntil: true, role: { select: { permissions: true } } },
  });
  // Same error for "no such staff" and "wrong PIN" to avoid enumeration.
  const invalid = new AppError("UNAUTHENTICATED", "Invalid PIN");
  if (!staff || !staff.pinHash) throw invalid;

  const settings = await prisma.tenantSettings.findUniqueOrThrow({
    where: { tenantId: ctx.tenantId },
    select: { pinMaxAttempts: true, pinLockoutSeconds: true },
  });

  if (staff.pinLockedUntil && staff.pinLockedUntil > new Date()) {
    throw new AppError("LOCKED", "Too many attempts. Try again later.", { lockedUntil: staff.pinLockedUntil.toISOString() });
  }

  const ok = await verifyPin(pin, staff.pinHash, env.pinPepper);
  if (!ok) {
    const rows = await prisma.$queryRaw<{ pinFailedCount: number; pinLockedUntil: Date | null }[]>`
      UPDATE "Staff"
      -- All right-hand sides see the OLD row. An expired lockout starts a fresh window.
      SET "pinFailedCount" = CASE WHEN "pinLockedUntil" IS NOT NULL AND "pinLockedUntil" <= now()
                                  THEN 1 ELSE "pinFailedCount" + 1 END,
          "pinLockedUntil" = CASE
            WHEN "pinLockedUntil" > now() THEN "pinLockedUntil"
            WHEN (CASE WHEN "pinLockedUntil" IS NOT NULL AND "pinLockedUntil" <= now()
                       THEN 1 ELSE "pinFailedCount" + 1 END) >= ${settings.pinMaxAttempts}::int
              THEN now() + make_interval(secs => ${settings.pinLockoutSeconds}::double precision)
            ELSE NULL END,
          "updatedAt" = now()
      WHERE "id" = ${staff.id}::uuid
      RETURNING "pinFailedCount", "pinLockedUntil"`;
    const after = rows[0];
    const locked = !!after?.pinLockedUntil && after.pinLockedUntil > new Date();
    await logActivity(prisma, {
      ...auditFrom(ctx),
      actorStaffId: staff.id,
      actionType: locked ? "AUTH_PIN_LOCKED" : "AUTH_PIN_FAILED",
      entityType: "Staff",
      entityId: staff.id,
      metadata: { purpose, failedCount: after?.pinFailedCount ?? null },
    });
    if (locked) throw new AppError("LOCKED", "Too many attempts. Try again later.", { lockedUntil: after!.pinLockedUntil!.toISOString() });
    throw invalid;
  }

  // Reset only if not locked meanwhile by a concurrent failure.
  const reset = await prisma.$executeRaw`
    UPDATE "Staff" SET "pinFailedCount" = 0, "pinLockedUntil" = NULL, "updatedAt" = now()
    WHERE "id" = ${staff.id}::uuid AND ("pinLockedUntil" IS NULL OR "pinLockedUntil" <= now())`;
  if (reset === 0) throw new AppError("LOCKED", "Too many attempts. Try again later.");

  return { id: staff.id, displayName: staff.displayName, permissions: staff.role.permissions };
}

export async function pinLogin(
  ctx: TerminalContext,
  input: { staffId: string; pin: string },
): Promise<{ sessionToken: string; expiresAt: string; staff: { id: string; displayName: string; permissions: string[] } }> {
  const staff = await verifyStaffPin(ctx, input.staffId, input.pin, "login");
  const exp = Math.floor(Date.now() / 1000) + STAFF_SESSION_TTL_SECONDS;
  const sessionToken = signToken({ typ: "staff", exp, tid: ctx.tenantId, trm: ctx.terminalId, sid: staff.id }, env.sessionSecret);
  await logActivity(prisma, { ...auditFrom(ctx), actorStaffId: staff.id, actionType: "AUTH_PIN_LOGIN", entityType: "Staff", entityId: staff.id });
  return { sessionToken, expiresAt: new Date(exp * 1000).toISOString(), staff };
}

/**
 * Resolve a staff session on a terminal. The token must be bound to THIS terminal, and
 * the staff/role are re-read so suspensions and permission changes apply immediately.
 */
export async function resolveStaffContext(ctx: TerminalContext, sessionToken: string | null | undefined): Promise<StaffContext> {
  if (!sessionToken) throw new AppError("UNAUTHENTICATED", "PIN required");
  const claims = verifyToken<{ typ: string; exp: number; tid: string; trm: string; sid: string }>(sessionToken, env.sessionSecret, "staff");
  if (!claims || claims.tid !== ctx.tenantId || claims.trm !== ctx.terminalId) throw new AppError("UNAUTHENTICATED", "PIN session expired");
  const staff = await prisma.staff.findFirst({
    where: { id: claims.sid, tenantId: ctx.tenantId, status: "ACTIVE", branches: { some: { branchId: ctx.branchId } } },
    select: { id: true, role: { select: { permissions: true } } },
  });
  if (!staff) throw new AppError("UNAUTHENTICATED", "Staff no longer active");
  return { ...ctx, staffId: staff.id, permissions: staff.role.permissions };
}

/** Back-office: map a verified Supabase Auth user id to a tenant staff context. */
export async function resolveBackOfficeContext(authUserId: string, ip?: string | null): Promise<BackOfficeContext> {
  const staff = await prisma.staff.findFirst({
    where: { authUserId, status: "ACTIVE" },
    select: { id: true, tenantId: true, role: { select: { permissions: true } } },
  });
  if (!staff) throw new AppError("FORBIDDEN", "No business is linked to this account");
  return { tenantId: staff.tenantId, staffId: staff.id, permissions: staff.role.permissions, ip: ip ?? null };
}

// ---------------------------------------------------------------------------
// Permission check with optional manager override
// ---------------------------------------------------------------------------

/**
 * Returns the approver id (null when the actor holds the permission themselves).
 * Throws FORBIDDEN with `requiresOverride: true` so the UI can open the manager PIN modal.
 */
export async function authorize(ctx: StaffContext, permission: Permission, override?: OverrideInput | null): Promise<string | null> {
  if (hasPermission(ctx.permissions, permission)) return null;
  if (!override) throw new AppError("FORBIDDEN", "Manager approval required", { requiresOverride: true, permission });
  if (override.managerStaffId === ctx.staffId) throw new AppError("FORBIDDEN", "You cannot approve your own action");
  const manager = await verifyStaffPin(ctx, override.managerStaffId, override.pin, "override");
  if (!hasPermission(manager.permissions, permission)) {
    throw new AppError("FORBIDDEN", "Approver lacks permission", { requiresOverride: true, permission });
  }
  return manager.id;
}

/** Back-office permission check (no overrides: back-office users act as themselves). */
export function requirePermission(ctx: { permissions: readonly string[] }, permission: Permission): void {
  if (!hasPermission(ctx.permissions, permission)) throw new AppError("FORBIDDEN", `Missing permission ${permission}`);
}
