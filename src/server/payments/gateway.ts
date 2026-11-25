import type { Dec } from "@/domain/money/decimal";

/** Provider-neutral payment gateway contract. Implementations: PayMongo (more can be added). */
export type GatewayMethod = "qrph" | "gcash" | "paymaya" | "card";

export interface CreateIntentInput {
  amount: Dec; // pesos, 2dp
  description: string;
  method: GatewayMethod;
  /** Our OrderPayment.id — sent as provider Idempotency-Key and metadata. */
  paymentId: string;
  orderId: string;
  expirySeconds: number;
  returnUrl?: string;
}

export interface CreatedIntent {
  intentId: string;
  /** QR Ph: image (data URL / base64) to render. */
  qrImage?: string | null;
  /** Redirect flows (e-wallet / card 3DS). */
  checkoutUrl?: string | null;
  expiresAt: Date;
}

export type NormalizedStatus = "PENDING" | "CAPTURED" | "FAILED" | "CANCELLED" | "EXPIRED";

export interface IntentStatus {
  status: NormalizedStatus;
  providerPaymentId?: string | null;
  amountCentavos?: number | null;
  failureReason?: string | null;
}

export interface RefundResult {
  providerRefundId: string;
  status: "PENDING" | "COMPLETED" | "FAILED";
}

export type WebhookEvent =
  | { kind: "payment"; eventId: string; type: string; intentId: string | null; providerPaymentId: string; status: NormalizedStatus; amountCentavos: number; livemode: boolean; failureReason?: string | null }
  | { kind: "refund"; eventId: string; type: string; providerRefundId: string; providerPaymentId: string | null; status: RefundResult["status"]; livemode: boolean }
  | { kind: "ignored"; eventId: string; type: string; livemode: boolean };

export interface GatewayAdapter {
  createIntent(input: CreateIntentInput): Promise<CreatedIntent>;
  retrieveIntent(intentId: string): Promise<IntentStatus>;
  refund(input: { providerPaymentId: string; amount: Dec; reason: string; idempotencyKey: string }): Promise<RefundResult>;
}

export class GatewayError extends Error {
  override name = "GatewayError";
  constructor(
    message: string,
    readonly httpStatus: number | null,
    readonly providerCode?: string | null,
  ) {
    super(message);
  }
}

/** Pesos (2dp) -> integer centavos, exactly. */
export function toCentavos(amount: Dec): number {
  const c = amount.times(100);
  if (!c.isInteger()) throw new RangeError("Amount must have at most 2 decimal places");
  if (c.greaterThan(Number.MAX_SAFE_INTEGER)) throw new RangeError("Amount too large");
  return c.toNumber();
}
