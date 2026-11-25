import "server-only";
import { randomUUID } from "node:crypto";
import { cookies, headers } from "next/headers";
import { ZodError, type ZodType } from "zod";
import type { StaffContext, TerminalContext } from "./context";
import { AppError, toHttpResponse } from "./errors";
import { log } from "./log";
import { authenticateTerminal, resolveStaffContext } from "./services/auth";

export const DEVICE_COOKIE = "pos_device";
export const STAFF_COOKIE = "pos_staff";

const secure = process.env.NODE_ENV === "production";

export async function setDeviceCookie(token: string) {
  (await cookies()).set(DEVICE_COOKIE, token, { httpOnly: true, secure, sameSite: "strict", path: "/", maxAge: 60 * 60 * 24 * 400 });
}
export async function setStaffCookie(token: string, expiresAt: string) {
  (await cookies()).set(STAFF_COOKIE, token, { httpOnly: true, secure, sameSite: "strict", path: "/", expires: new Date(expiresAt) });
}
export async function clearStaffCookie() {
  (await cookies()).delete(STAFF_COOKIE);
}

async function clientIp(): Promise<string | null> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}

export async function terminalContext(): Promise<TerminalContext> {
  return authenticateTerminal((await cookies()).get(DEVICE_COOKIE)?.value, await clientIp());
}

export async function staffContext(): Promise<StaffContext> {
  const t = await terminalContext();
  return resolveStaffContext(t, (await cookies()).get(STAFF_COOKIE)?.value);
}

export async function parseBody<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    throw new AppError("BAD_REQUEST", "Body must be JSON");
  }
  return schema.parse(json);
}

/**
 * Route wrapper: uniform error shape, request id, structured log. Mutating requests must
 * come from our own origin (CSRF defence on top of SameSite=strict cookies).
 */
export function route<A extends unknown[]>(fn: (req: Request, ...args: A) => Promise<unknown>) {
  return async (req: Request, ...args: A): Promise<Response> => {
    const requestId = randomUUID();
    const started = Date.now();
    try {
      if (req.method !== "GET") {
        const origin = req.headers.get("origin");
        const host = req.headers.get("host");
        if (origin && host && new URL(origin).host !== host) throw new AppError("FORBIDDEN", "Cross-origin request blocked");
      }
      const data = await fn(req, ...args);
      return data instanceof Response ? data : Response.json(data ?? { ok: true }, { headers: { "x-request-id": requestId } });
    } catch (err) {
      if (err instanceof ZodError) {
        return Response.json(
          { error: { code: "BAD_REQUEST", message: "Invalid input", details: { issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, requestId } },
          { status: 400 },
        );
      }
      if (!(err instanceof AppError)) log.error("request.failed", { requestId, path: new URL(req.url).pathname, err: err as Error });
      return toHttpResponse(err, requestId);
    } finally {
      log.debug("request", { requestId, method: req.method, path: new URL(req.url).pathname, durationMs: Date.now() - started });
    }
  };
}
