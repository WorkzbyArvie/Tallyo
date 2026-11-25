import "server-only";
import type { Prisma } from "@prisma/client";
import { computeAttendance, distanceMeters, ipInCidrs, type BreakSpan } from "@/domain/attendance/compute";
import { auditFrom, logActivity } from "../audit";
import type { TerminalContext } from "../context";
import { prisma, TX_OPTS } from "../db";
import { AppError } from "../errors";
import { assertUuid } from "../idempotency";
import { verifyStaffPin } from "./auth";
import { requireModule } from "./modules";

/**
 * Punches are made at the terminal with the staff member's own PIN (no full session needed).
 * Offline punches carry the device timestamp; accepted within MAX_OFFLINE_AGE and not in the future.
 */
const MAX_OFFLINE_AGE_MS = 72 * 60 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
const SCHEDULE_EARLY_WINDOW_MS = 4 * 60 * 60 * 1000;

interface PunchInput {
  staffId: string;
  pin: string;
  idempotencyKey: string;
  /** Device time of the punch (required when offline). */
  at?: string | null;
  offline?: boolean;
  latitude?: number | null;
  longitude?: number | null;
}

function punchTime(input: PunchInput): Date {
  if (!input.offline || !input.at) return new Date();
  const at = new Date(input.at);
  const now = Date.now();
  if (Number.isNaN(at.getTime())) throw new AppError("BAD_REQUEST", "Invalid punch time");
  if (at.getTime() > now + MAX_CLOCK_SKEW_MS) throw new AppError("BAD_REQUEST", "Punch time is in the future");
  if (now - at.getTime() > MAX_OFFLINE_AGE_MS) throw new AppError("BAD_REQUEST", "Offline punch too old; ask a manager to record it");
  return at;
}

async function checkLocation(ctx: TerminalContext, input: PunchInput) {
  const branch = await prisma.branch.findUniqueOrThrow({ where: { id: ctx.branchId }, select: { allowedIpCidrs: true, latitude: true, longitude: true, geofenceMeters: true } });
  // IP is meaningless for an offline punch replayed later; skip it then.
  if (!input.offline && branch.allowedIpCidrs.length && !(ctx.ip && ipInCidrs(ctx.ip, branch.allowedIpCidrs))) {
    throw new AppError("FORBIDDEN", "Clock-in is only allowed from the store network");
  }
  if (branch.geofenceMeters && branch.latitude && branch.longitude) {
    if (input.latitude == null || input.longitude == null) throw new AppError("FORBIDDEN", "Location is required to clock in");
    const dist = distanceMeters(Number(branch.latitude), Number(branch.longitude), input.latitude, input.longitude);
    if (dist > branch.geofenceMeters) throw new AppError("FORBIDDEN", `You are ${Math.round(dist)} m from the store`);
  }
}

export async function clockIn(ctx: TerminalContext, input: PunchInput) {
  assertUuid(input.idempotencyKey);
  await requireModule(prisma, ctx.tenantId, "ATTENDANCE");
  const existing = await prisma.staffAttendance.findUnique({ where: { tenantId_clockInKey: { tenantId: ctx.tenantId, clockInKey: input.idempotencyKey } } });
  if (existing) return existing; // replay
  await verifyStaffPin(ctx, input.staffId, input.pin, "login");
  await checkLocation(ctx, input);
  const at = punchTime(input);

  const schedule = await prisma.staffSchedule.findFirst({
    where: { tenantId: ctx.tenantId, staffId: input.staffId, branchId: ctx.branchId, startsAt: { lte: new Date(at.getTime() + SCHEDULE_EARLY_WINDOW_MS) }, endsAt: { gte: at } },
    orderBy: { startsAt: "asc" },
    select: { id: true },
  });

  try {
    return await prisma.$transaction(async (tx) => {
      const rec = await tx.staffAttendance.create({
        data: {
          tenantId: ctx.tenantId,
          staffId: input.staffId,
          branchId: ctx.branchId,
          terminalId: ctx.terminalId,
          scheduleId: schedule?.id ?? null,
          clockInAt: at,
          clockInKey: input.idempotencyKey,
          clockInIp: input.offline ? null : (ctx.ip ?? null),
          clockInLat: input.latitude?.toFixed(6) ?? null,
          clockInLng: input.longitude?.toFixed(6) ?? null,
          capturedOffline: input.offline === true,
        },
      });
      await logActivity(tx, { ...auditFrom(ctx), actorStaffId: input.staffId, actionType: "ATTENDANCE_CLOCK_IN", entityType: "StaffAttendance", entityId: rec.id, metadata: { at: at.toISOString(), offline: input.offline === true } });
      return rec;
    }, TX_OPTS);
  } catch (e) {
    // attendance_one_open_per_staff partial unique index (rls.sql)
    if ((e as { code?: string }).code === "P2002" || String(e).includes("attendance_one_open_per_staff")) {
      throw new AppError("INVALID_STATE", "Already clocked in");
    }
    throw e;
  }
}

async function lockOpenRecord(tx: Prisma.TransactionClient, ctx: TerminalContext, staffId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "staff_attendance"
    WHERE "tenantId" = ${ctx.tenantId}::uuid AND "staffId" = ${staffId}::uuid AND "status" <> 'CLOCKED_OUT'
    FOR UPDATE`;
  if (!rows.length) return null;
  return tx.staffAttendance.findUniqueOrThrow({ where: { id: rows[0]!.id }, include: { schedule: true } });
}

export async function toggleBreak(ctx: TerminalContext, input: PunchInput & { action: "START" | "END" }) {
  assertUuid(input.idempotencyKey);
  await requireModule(prisma, ctx.tenantId, "ATTENDANCE");
  await verifyStaffPin(ctx, input.staffId, input.pin, "login");
  const at = punchTime(input);
  return prisma.$transaction(async (tx) => {
    const rec = await lockOpenRecord(tx, ctx, input.staffId);
    if (!rec) throw new AppError("INVALID_STATE", "Not clocked in");
    const breaks = (rec.breaks as unknown as (BreakSpan & { key: string; endKey?: string })[]) ?? [];
    if (breaks.some((b) => b.key === input.idempotencyKey || b.endKey === input.idempotencyKey)) return rec; // replay
    const open = breaks.find((b) => !b.end);
    if (input.action === "START") {
      if (open) throw new AppError("INVALID_STATE", "Already on break");
      breaks.push({ start: at.toISOString(), end: null, key: input.idempotencyKey });
    } else {
      if (!open) throw new AppError("INVALID_STATE", "Not on break");
      open.end = at.toISOString();
      open.endKey = input.idempotencyKey;
    }
    const updated = await tx.staffAttendance.update({
      where: { id: rec.id },
      data: { breaks: breaks as unknown as Prisma.InputJsonValue, status: input.action === "START" ? "ON_BREAK" : "CLOCKED_IN" },
    });
    await logActivity(tx, { ...auditFrom(ctx), actorStaffId: input.staffId, actionType: input.action === "START" ? "ATTENDANCE_BREAK_START" : "ATTENDANCE_BREAK_END", entityType: "StaffAttendance", entityId: rec.id, metadata: { at: at.toISOString() } });
    return updated;
  }, TX_OPTS);
}

export async function clockOut(ctx: TerminalContext, input: PunchInput) {
  assertUuid(input.idempotencyKey);
  await requireModule(prisma, ctx.tenantId, "ATTENDANCE");
  const replay = await prisma.staffAttendance.findUnique({ where: { tenantId_clockOutKey: { tenantId: ctx.tenantId, clockOutKey: input.idempotencyKey } } });
  if (replay) return replay;
  await verifyStaffPin(ctx, input.staffId, input.pin, "login");
  const at = punchTime(input);

  return prisma.$transaction(async (tx) => {
    const rec = await lockOpenRecord(tx, ctx, input.staffId);
    if (!rec) throw new AppError("INVALID_STATE", "Not clocked in");
    if (at < rec.clockInAt) throw new AppError("BAD_REQUEST", "Clock-out cannot be before clock-in");
    const summary = computeAttendance({
      clockInAt: rec.clockInAt,
      clockOutAt: at,
      breaks: (rec.breaks as unknown as BreakSpan[]) ?? [],
      schedule: rec.schedule ? { startsAt: rec.schedule.startsAt, endsAt: rec.schedule.endsAt, breakMinutes: rec.schedule.breakMinutes } : null,
    });
    const updated = await tx.staffAttendance.update({
      where: { id: rec.id },
      data: { status: "CLOCKED_OUT", clockOutAt: at, clockOutKey: input.idempotencyKey, ...summary },
    });
    await logActivity(tx, { ...auditFrom(ctx), actorStaffId: input.staffId, actionType: "ATTENDANCE_CLOCK_OUT", entityType: "StaffAttendance", entityId: rec.id, metadata: { at: at.toISOString(), ...summary } });
    return updated;
  }, TX_OPTS);
}
