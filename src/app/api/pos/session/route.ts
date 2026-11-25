import { loginSchema } from "@/server/api/schemas";
import { auditFrom, logActivity } from "@/server/audit";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { clearStaffCookie, parseBody, route, setStaffCookie, staffContext, terminalContext } from "@/server/http";
import { pinLogin } from "@/server/services/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Who is signed in on this register (401 when locked). */
export const GET = route(async () => {
  const ctx = await staffContext();
  const s = await prisma.staff.findUniqueOrThrow({ where: { id: ctx.staffId }, select: { id: true, displayName: true, role: { select: { name: true } } } });
  return { staff: { id: s.id, displayName: s.displayName, role: s.role.name, permissions: ctx.permissions } };
});

/** PIN sign-in. */
export const POST = route(async (req) => {
  const body = await parseBody(req, loginSchema);
  const t = await terminalContext();
  const res = await pinLogin(t, body);
  await setStaffCookie(res.sessionToken, res.expiresAt);
  return { staff: { id: res.staff.id, displayName: res.staff.displayName, permissions: res.staff.permissions } };
});

/** Lock the register (manual or idle). */
export const DELETE = route(async (req) => {
  const reason = new URL(req.url).searchParams.get("reason") === "idle" ? "AUTH_IDLE_LOCK" : "AUTH_LOGOUT";
  try {
    const ctx = await staffContext();
    await logActivity(prisma, { ...auditFrom(ctx), actionType: reason, entityType: "Staff", entityId: ctx.staffId });
  } catch (e) {
    if (!(e instanceof AppError)) throw e; // already locked/expired: still clear the cookie
  }
  await clearStaffCookie();
  return { locked: true };
});
