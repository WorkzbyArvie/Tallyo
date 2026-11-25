import { createHmac } from "node:crypto";
import type { Dec } from "@/domain/money/decimal";
import {
  GatewayError,
  toCentavos,
  type CreateIntentInput,
  type CreatedIntent,
  type GatewayAdapter,
  type IntentStatus,
  type NormalizedStatus,
  type RefundResult,
  type WebhookEvent,
} from "./gateway";
import { safeEqual } from "../security/crypto";

/**
 * PayMongo adapter (https://docs.paymongo.com).
 * Verified against docs on 2026-11-25 — see docs/Payments - PayMongo.md for sources and the
 * points PayMongo's own docs disagree on (handled defensively below).
 *
 * Flow for QR Ph: create Payment Intent (amount in centavos) -> create Payment Method
 * {type:"qrph"} -> attach -> next_action.code.image_url holds the QR (base64).
 */
const API = "https://api.paymongo.com/v1";

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

interface PayMongoErrorBody {
  errors?: { code?: string; detail?: string }[];
}

export class PayMongoAdapter implements GatewayAdapter {
  constructor(
    private readonly secretKey: string,
    private readonly fetchImpl: FetchLike = fetch as unknown as FetchLike,
    private readonly timeoutMs = 15_000,
  ) {
    if (!/^sk_(test|live)_/.test(secretKey)) throw new Error("PayMongo secret key must start with sk_test_ or sk_live_");
  }

  private async call<T>(method: "GET" | "POST", path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Basic ${Buffer.from(`${this.secretKey}:`).toString("base64")}`,
      Accept: "application/json",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (idempotencyKey && method === "POST") headers["Idempotency-Key"] = idempotencyKey;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res;
    try {
      res = await this.fetchImpl(`${API}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: controller.signal,
      });
    } catch (e) {
      throw new GatewayError(`PayMongo unreachable: ${(e as Error).message}`, null);
    } finally {
      clearTimeout(timer);
    }
    const json = (await res.json().catch(() => ({}))) as T & PayMongoErrorBody;
    if (!res.ok) {
      const err = json.errors?.[0];
      throw new GatewayError(err?.detail ?? `PayMongo HTTP ${res.status}`, res.status, err?.code ?? null);
    }
    return json;
  }

  async createIntent(input: CreateIntentInput): Promise<CreatedIntent> {
    // Provider-side minimums are enforced by PayMongo (surfaced as GatewayError).
    const amount = toCentavos(input.amount);

    const intent = await this.call<{ data: { id: string; attributes: { client_key: string } } }>(
      "POST",
      "/payment_intents",
      {
        data: {
          attributes: {
            amount,
            currency: "PHP",
            payment_method_allowed: [input.method],
            description: input.description.slice(0, 255),
            metadata: { paymentId: input.paymentId, orderId: input.orderId },
          },
        },
      },
      `${input.paymentId}:intent`,
    );

    const method = await this.call<{ data: { id: string } }>(
      "POST",
      "/payment_methods",
      {
        data: {
          attributes: {
            type: input.method,
            ...(input.method === "qrph" ? { expiry_seconds: Math.min(9000, Math.max(60, input.expirySeconds)) } : {}),
          },
        },
      },
      `${input.paymentId}:method`,
    );

    const attached = await this.call<{
      data: { id: string; attributes: { status: string; next_action?: { type?: string; code?: { image_url?: string }; redirect?: { url?: string } } } };
    }>(
      "POST",
      `/payment_intents/${encodeURIComponent(intent.data.id)}/attach`,
      {
        data: {
          attributes: {
            payment_method: method.data.id,
            client_key: intent.data.attributes.client_key,
            ...(input.returnUrl ? { return_url: input.returnUrl } : {}),
          },
        },
      },
      `${input.paymentId}:attach`,
    );

    const next = attached.data.attributes.next_action;
    const qrRaw = next?.code?.image_url ?? null;
    return {
      intentId: intent.data.id,
      qrImage: qrRaw && !qrRaw.startsWith("data:") && !qrRaw.startsWith("http") ? `data:image/png;base64,${qrRaw}` : qrRaw,
      checkoutUrl: next?.redirect?.url ?? null,
      expiresAt: new Date(Date.now() + input.expirySeconds * 1000),
    };
  }

  async retrieveIntent(intentId: string): Promise<IntentStatus> {
    const res = await this.call<{
      data: { attributes: { status: string; amount: number; payments?: { id: string; attributes: { status: string } }[]; last_payment_error?: { failed_message?: string } | null } };
    }>("GET", `/payment_intents/${encodeURIComponent(intentId)}`);
    const a = res.data.attributes;
    const paid = a.payments?.find((p) => p.attributes.status === "paid");
    return {
      status: mapIntentStatus(a.status, !!a.last_payment_error),
      providerPaymentId: paid?.id ?? null,
      amountCentavos: a.amount,
      failureReason: a.last_payment_error?.failed_message ?? null,
    };
  }

  async refund(input: { providerPaymentId: string; amount: Dec; reason: string; idempotencyKey: string }): Promise<RefundResult> {
    const res = await this.call<{ data: { id: string; attributes: { status: string } } }>(
      "POST",
      "/refunds",
      {
        data: {
          attributes: {
            amount: toCentavos(input.amount),
            payment_id: input.providerPaymentId,
            reason: "others", // PayMongo enum: duplicate | fraudulent | others
            notes: input.reason.slice(0, 255),
          },
        },
      },
      input.idempotencyKey,
    );
    return { providerRefundId: res.data.id, status: mapRefundStatus(res.data.attributes.status) };
  }
}

export function mapIntentStatus(status: string, hasError: boolean): NormalizedStatus {
  switch (status) {
    case "succeeded":
      return "CAPTURED";
    case "cancelled":
      return "CANCELLED";
    case "awaiting_payment_method":
      // Back to awaiting after an attempt = that attempt failed.
      return hasError ? "FAILED" : "PENDING";
    default: // awaiting_next_action | processing
      return "PENDING";
  }
}

export function mapRefundStatus(status: string): RefundResult["status"] {
  if (status === "succeeded") return "COMPLETED";
  if (status === "failed") return "FAILED";
  return "PENDING"; // pending | processing
}

// ---------------------------------------------------------------------------
// Webhooks
// ---------------------------------------------------------------------------

/**
 * Verify `Paymongo-Signature`. PayMongo documents two shapes; both are accepted:
 *   1. "t=<unix>,te=<hex>,li=<hex>" — HMAC-SHA256(secret, `${t}.${rawBody}`); compare te
 *      (test mode) or li (live mode); t must be within `toleranceSeconds`.
 *   2. "<hex>" — HMAC-SHA256(secret, rawBody).
 * Comparison is constant-time. Returns false on any malformation.
 */
export function verifyPayMongoSignature(
  rawBody: string,
  header: string | null,
  secret: string,
  opts: { livemode: boolean; nowMs?: number; toleranceSeconds?: number },
): boolean {
  if (!header || !secret) return false;
  const h = header.trim();
  if (!h.includes("=")) {
    return /^[0-9a-f]{64}$/i.test(h) && safeEqual(h.toLowerCase(), createHmac("sha256", secret).update(rawBody).digest("hex"));
  }
  const parts = new Map<string, string>();
  for (const seg of h.split(",")) {
    const i = seg.indexOf("=");
    if (i > 0) parts.set(seg.slice(0, i).trim(), seg.slice(i + 1).trim());
  }
  const t = parts.get("t");
  const sig = parts.get(opts.livemode ? "li" : "te");
  if (!t || !/^\d+$/.test(t) || !sig || !/^[0-9a-f]{64}$/i.test(sig)) return false;
  const tolerance = opts.toleranceSeconds ?? 300;
  const now = Math.floor((opts.nowMs ?? Date.now()) / 1000);
  if (Math.abs(now - Number(t)) > tolerance) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  return safeEqual(sig.toLowerCase(), expected);
}

/** Peek livemode before verification (needed to pick te vs li). Never trust other fields yet. */
export function peekLivemode(rawBody: string): boolean {
  try {
    const j = JSON.parse(rawBody) as { data?: { attributes?: { livemode?: unknown } } };
    return j.data?.attributes?.livemode === true;
  } catch {
    return false;
  }
}

/** Normalize a VERIFIED PayMongo event. */
export function parsePayMongoEvent(rawBody: string): WebhookEvent {
  const j = JSON.parse(rawBody) as {
    data: {
      id: string;
      attributes: {
        type: string;
        livemode: boolean;
        data: { id: string; type?: string; attributes: Record<string, unknown> };
      };
    };
  };
  const eventId = j.data.id;
  const type = j.data.attributes.type;
  const livemode = j.data.attributes.livemode === true;
  const res = j.data.attributes.data;
  const attrs = res?.attributes ?? {};

  switch (type) {
    case "payment.paid":
    case "payment.failed": {
      const failed = type === "payment.failed";
      const err = attrs.last_payment_error as { failed_message?: string } | undefined;
      return {
        kind: "payment",
        eventId,
        type,
        intentId: typeof attrs.payment_intent_id === "string" ? attrs.payment_intent_id : null,
        providerPaymentId: res.id,
        status: failed ? "FAILED" : "CAPTURED",
        amountCentavos: Number(attrs.amount ?? 0),
        livemode,
        failureReason: failed ? (err?.failed_message ?? (attrs.failed_message as string | undefined) ?? "Payment failed") : null,
      };
    }
    // PayMongo docs list both names for QR expiry.
    case "qrph.expired":
    case "qr.expired":
      return {
        kind: "payment",
        eventId,
        type,
        intentId: typeof attrs.payment_intent_id === "string" ? attrs.payment_intent_id : (res.type === "payment_intent" ? res.id : null),
        providerPaymentId: res.id,
        status: "EXPIRED",
        amountCentavos: Number(attrs.amount ?? 0),
        livemode,
      };
    // PayMongo docs list both names for refund updates.
    case "payment.refund.updated":
    case "refund.updated":
    case "payment.refunded":
      return {
        kind: "refund",
        eventId,
        type,
        providerRefundId: type === "payment.refunded" ? String(((attrs.refunds as { id?: string }[] | undefined) ?? [])[0]?.id ?? "") : res.id,
        providerPaymentId: typeof attrs.payment_id === "string" ? attrs.payment_id : type === "payment.refunded" ? res.id : null,
        status: type === "payment.refunded" ? "COMPLETED" : mapRefundStatus(String(attrs.status ?? "")),
        livemode,
      };
    default:
      return { kind: "ignored", eventId, type, livemode };
  }
}
