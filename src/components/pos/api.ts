"use client";

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly details: Record<string, unknown> | null = null,
  ) {
    super(message);
  }
  get requiresOverride(): boolean {
    return this.code === "FORBIDDEN" && this.details?.requiresOverride === true;
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new ApiError("NETWORK", "No connection to the server", 0);
  }
  const json = (await res.json().catch(() => null)) as { error?: { code: string; message: string; details?: Record<string, unknown> | null } } | null;
  if (!res.ok) {
    const e = json?.error;
    const firstIssue = (e?.details?.issues as { message: string }[] | undefined)?.[0]?.message;
    throw new ApiError(e?.code ?? "HTTP_" + res.status, firstIssue ?? e?.message ?? `Request failed (${res.status})`, res.status, e?.details ?? null);
  }
  return json as T;
}
