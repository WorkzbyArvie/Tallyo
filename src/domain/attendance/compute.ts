/**
 * Timekeeping math (pure). All inputs are absolute instants; results are whole minutes
 * (floored), which is the conservative choice for payroll.
 */
export interface BreakSpan {
  start: string; // ISO
  end?: string | null;
}

export interface AttendanceInput {
  clockInAt: Date;
  clockOutAt: Date;
  breaks: readonly BreakSpan[];
  schedule?: { startsAt: Date; endsAt: Date; breakMinutes: number } | null;
  /** Grace period before a punch counts as late (default 0). */
  lateGraceMinutes?: number;
}

export interface AttendanceSummary {
  workedMinutes: number;
  breakMinutes: number;
  lateMinutes: number;
  earlyOutMinutes: number;
  undertimeMinutes: number;
  overtimeMinutes: number;
}

const MIN = 60_000;
const minutesBetween = (a: Date, b: Date) => Math.max(0, Math.floor((b.getTime() - a.getTime()) / MIN));

export function computeAttendance(input: AttendanceInput): AttendanceSummary {
  const { clockInAt, clockOutAt, schedule } = input;
  if (clockOutAt < clockInAt) throw new RangeError("clockOutAt must be after clockInAt");

  let breakMinutes = 0;
  for (const b of input.breaks) {
    const start = new Date(b.start);
    const end = b.end ? new Date(b.end) : clockOutAt; // open break closes at clock-out
    const s = start < clockInAt ? clockInAt : start;
    const e = end > clockOutAt ? clockOutAt : end;
    breakMinutes += minutesBetween(s, e);
  }

  const workedMinutes = Math.max(0, minutesBetween(clockInAt, clockOutAt) - breakMinutes);
  if (!schedule) {
    return { workedMinutes, breakMinutes, lateMinutes: 0, earlyOutMinutes: 0, undertimeMinutes: 0, overtimeMinutes: 0 };
  }

  const grace = input.lateGraceMinutes ?? 0;
  const lateRaw = minutesBetween(schedule.startsAt, clockInAt);
  const lateMinutes = lateRaw > grace ? lateRaw : 0;
  const earlyOutMinutes = minutesBetween(clockOutAt, schedule.endsAt);
  const scheduledWork = Math.max(0, minutesBetween(schedule.startsAt, schedule.endsAt) - schedule.breakMinutes);
  const undertimeMinutes = Math.max(0, scheduledWork - workedMinutes);
  // Overtime counts only work beyond scheduled end (pre-shift early arrival is not OT).
  const overtimeMinutes = Math.max(0, minutesBetween(schedule.endsAt, clockOutAt));
  return { workedMinutes, breakMinutes, lateMinutes, earlyOutMinutes, undertimeMinutes, overtimeMinutes };
}

/** Haversine distance in meters — for optional geofence on clock-in. */
export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** IPv4 CIDR match (IPv6 addresses never match an IPv4 CIDR). */
export function ipInCidrs(ip: string, cidrs: readonly string[]): boolean {
  const toInt = (v: string): number | null => {
    const parts = v.split(".");
    if (parts.length !== 4) return null;
    let n = 0;
    for (const p of parts) {
      const x = Number(p);
      if (!Number.isInteger(x) || x < 0 || x > 255 || p === "") return null;
      n = n * 256 + x;
    }
    return n;
  };
  const addr = toInt(ip.replace(/^::ffff:/, ""));
  if (addr === null) return false;
  return cidrs.some((cidr) => {
    const [base, bitsStr] = cidr.split("/");
    const baseInt = toInt(base ?? "");
    const bits = bitsStr === undefined ? 32 : Number(bitsStr);
    if (baseInt === null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
    const block = 2 ** (32 - bits);
    return Math.floor(addr / block) === Math.floor(baseInt / block);
  });
}
