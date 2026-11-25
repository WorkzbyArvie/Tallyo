---
title: Payments - PayMongo
tags:
  - payments
  - integration
---

# Payments: PayMongo

Code: `src/server/payments/` (`gateway.ts` interface, `paymongo.ts` adapter, `credentials.ts`, `webhook.ts`) and `src/server/services/orders.ts` (`createGatewayPayment`, `applyGatewayStatus`, `refundOrder`).

## Merchant setup (per tenant)

1. In the PayMongo dashboard, create a webhook pointing to `https://<your-domain>/api/webhooks/paymongo/<tenantId>`. Subscribe to `payment.paid`, `payment.failed`, `qrph.expired` / `qr.expired`, and `payment.refund.updated`.
2. In **Settings → Payments**, save the secret key (`sk_test_…` or `sk_live_…`) and the webhook signing secret. Both are envelope-encrypted, AAD-bound to the tenant and mode.
3. If a live credential exists it is used; otherwise the test one is.

## Flow

```mermaid
sequenceDiagram
  participant POS
  participant API as Next.js API
  participant PM as PayMongo
  POS->>API: createGatewayPayment(key K)
  API->>API: tx: reserve PENDING payment (amount ≤ due incl. other PENDING)
  API->>PM: POST /payment_intents (Idempotency-Key: paymentId:intent)
  API->>PM: POST /payment_methods {type: qrph}
  API->>PM: POST /payment_intents/{id}/attach
  PM-->>API: next_action.code.image_url (QR)
  API-->>POS: QR + expiresAt
  PM->>API: webhook payment.paid (signed)
  API->>API: verify → store event (dedupe) → applyGatewayStatus → settleOrder
```

- **Double collection is prevented.** A live `PENDING` QR reserves its amount, so cash cannot also be taken for the same balance.
- **Crash safety.** The provider `Idempotency-Key` is derived from our payment id, so a retry reuses the same PayMongo intent.
- **Late captures.** A capture arriving after the cashier cancelled or the QR expired is **recorded**, never ignored, and flagged with `needsReview` in the activity log for a refund.
- **Polling fallback.** `refreshGatewayPayment` calls `GET /payment_intents/{id}` and applies the **same** transition function.

## Verified against PayMongo docs (2026-11-25)

| Fact | Source |
| --- | --- |
| Basic auth with the secret key as username; amounts in centavos | docs.paymongo.com reference |
| `Idempotency-Key` header supported on POST, 24 h retention | `/reference/idempotent-requests` |
| QR Ph: intent → payment method `qrph` → attach → `next_action.code.image_url` (base64) | `/docs/payment-acceptance-qr-ph-api` |
| QR expiry 60–9000 s (`expiry_seconds`), default 30 min | same |
| Refunds: `POST /v1/refunds`, `reason` ∈ `duplicate` / `fraudulent` / `others` | `/docs/payment-acceptance-refunds` |
| Intent statuses: `awaiting_payment_method`, `awaiting_next_action`, `processing`, `succeeded`, `cancelled` | `/docs/payment-acceptance-key-concepts` |

> [!warning] PayMongo's own docs disagree on these, so the code accepts **both** variants
> - **Signature header format:** either `t=…,te=…,li=…` with HMAC over `"{t}.{body}"`, or a bare hex HMAC of the body. Both are verified in constant time, with a 5-minute timestamp tolerance for the `t=` form.
> - **QR expiry event:** `qrph.expired` vs `qr.expired`.
> - **Refund event:** `payment.refund.updated` vs `refund.updated` (and `payment.refunded`).
>
> **Before go-live:** send a test webhook from the dashboard and confirm it returns 200. If it returns 401, the header format differs from both variants. Capture the raw header in the logs and adjust `verifyPayMongoSignature`.

## Refunds

- Refunds are tender-aware and allocated **newest payment first**.
- Cash and manual refunds complete immediately; cash comes out of the current shift's drawer.
- Gateway refunds are created `PENDING` and sent to PayMongo **after** the DB commit (provider idempotency key = refund tender id). A webhook later marks them completed.
- If the provider call fails, the tender becomes `FAILED`, appears in `failedGatewayRefunds()` for the back office, and `processGatewayRefundTender` can retry it.
