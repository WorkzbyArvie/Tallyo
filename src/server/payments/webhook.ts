import "server-only";
import { Prisma } from "@prisma/client";
import { prisma, TX_OPTS } from "../db";
import { log } from "../log";
import { applyGatewayRefundStatus, applyGatewayStatus } from "../services/orders";
import { loadGatewayCredentials } from "./credentials";
import { parsePayMongoEvent, peekLivemode, verifyPayMongoSignature } from "./paymongo";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WebhookOutcome {
  status: number;
  body: { ok: boolean; duplicate?: boolean; error?: string };
}

/**
 * PayMongo webhook. URL is per tenant (/api/webhooks/paymongo/{tenantId}) so we know which
 * signing secret to use. Order of operations:
 *   verify signature on RAW body -> persist event (dedupe on provider event id) ->
 *   apply the shared payment transition in a transaction -> mark processed.
 * 2xx = done (incl. duplicates); 5xx = PayMongo retries (up to 12x).
 */
export async function handlePayMongoWebhook(tenantId: string, rawBody: string, signature: string | null): Promise<WebhookOutcome> {
  if (!UUID_RE.test(tenantId)) return { status: 404, body: { ok: false } };

  const creds = await loadGatewayCredentials(tenantId, "PAYMONGO");
  if (!creds.length) return { status: 404, body: { ok: false } };

  const livemode = peekLivemode(rawBody);
  const candidates = [...creds.filter((c) => c.isLive === livemode), ...creds.filter((c) => c.isLive !== livemode)];
  const verified = candidates.find((c) => verifyPayMongoSignature(rawBody, signature, c.secrets.webhookSecret, { livemode }));
  if (!verified) {
    log.warn("webhook.paymongo.bad_signature", { tenantId });
    return { status: 401, body: { ok: false, error: "invalid signature" } };
  }
  if (verified.isLive !== livemode) {
    log.warn("webhook.paymongo.mode_mismatch", { tenantId, livemode });
    return { status: 400, body: { ok: false, error: "mode mismatch" } };
  }

  let event;
  try {
    event = parsePayMongoEvent(rawBody);
  } catch {
    return { status: 400, body: { ok: false, error: "malformed payload" } };
  }

  // Persist first (dedupe). A replay of an already-processed event is acknowledged.
  let record;
  try {
    record = await prisma.paymentWebhookEvent.create({
      data: { tenantId, provider: "PAYMONGO", providerEventId: event.eventId, eventType: event.type, signatureValid: true, payload: JSON.parse(rawBody) as Prisma.InputJsonValue },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      record = await prisma.paymentWebhookEvent.findUniqueOrThrow({ where: { provider_providerEventId: { provider: "PAYMONGO", providerEventId: event.eventId } } });
      if (record.tenantId !== tenantId) return { status: 400, body: { ok: false } };
      if (record.processedAt) return { status: 200, body: { ok: true, duplicate: true } };
    } else {
      throw e;
    }
  }

  try {
    const paymentId = await prisma.$transaction(async (tx) => {
      if (event.kind === "payment") {
        const payment = await tx.orderPayment.findFirst({
          where: {
            tenantId,
            provider: "PAYMONGO",
            OR: [...(event.intentId ? [{ providerIntentId: event.intentId }] : []), { providerPaymentId: event.providerPaymentId }],
          },
          select: { id: true },
        });
        if (!payment) {
          log.warn("webhook.paymongo.unknown_payment", { tenantId, eventId: event.eventId, intentId: event.intentId });
          return null; // acknowledged; nothing to do (e.g. payment created outside this POS)
        }
        if (event.status !== "PENDING") {
          await applyGatewayStatus(tx, {
            tenantId,
            paymentId: payment.id,
            status: event.status,
            providerPaymentId: event.providerPaymentId,
            amountCentavos: event.status === "CAPTURED" ? event.amountCentavos : null,
            failureReason: event.failureReason ?? null,
            source: "webhook",
          });
        }
        return payment.id;
      }
      if (event.kind === "refund" && event.providerRefundId) {
        await applyGatewayRefundStatus(tx, { tenantId, providerRefundId: event.providerRefundId, status: event.status });
      }
      return null;
    }, TX_OPTS);

    await prisma.paymentWebhookEvent.update({ where: { id: record.id }, data: { processedAt: new Date(), paymentId, processingError: null, attempts: { increment: 1 } } });
    return { status: 200, body: { ok: true } };
  } catch (e) {
    log.error("webhook.paymongo.processing_failed", { tenantId, eventId: event.eventId, err: e as Error });
    await prisma.paymentWebhookEvent.update({ where: { id: record.id }, data: { processingError: String((e as Error).message).slice(0, 1000), attempts: { increment: 1 } } });
    return { status: 500, body: { ok: false, error: "processing failed" } };
  }
}
