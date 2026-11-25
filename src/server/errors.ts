export type ErrorCode =
  | "BAD_REQUEST"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "IDEMPOTENCY_MISMATCH"
  | "LOCKED"
  | "MODULE_DISABLED"
  | "NOT_ENTITLED"
  | "INSUFFICIENT_STOCK"
  | "INVALID_STATE"
  | "GATEWAY_ERROR"
  | "OFFLINE_UNAVAILABLE";

const STATUS: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  IDEMPOTENCY_MISMATCH: 409,
  LOCKED: 423,
  MODULE_DISABLED: 403,
  NOT_ENTITLED: 402,
  INSUFFICIENT_STOCK: 409,
  INVALID_STATE: 409,
  GATEWAY_ERROR: 502,
  OFFLINE_UNAVAILABLE: 503,
};

/** Expected, user-facing failure. Anything else is a 500 and is logged with stack. */
export class AppError extends Error {
  override name = "AppError";
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.status = STATUS[code];
  }
}

export function toHttpResponse(err: unknown, requestId?: string): Response {
  if (err instanceof AppError) {
    return Response.json(
      { error: { code: err.code, message: err.message, details: err.details ?? null, requestId } },
      { status: err.status },
    );
  }
  return Response.json({ error: { code: "INTERNAL", message: "Internal error", requestId } }, { status: 500 });
}
