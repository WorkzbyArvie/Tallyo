---
title: Concurrency, Idempotency & Offline
tags:
  - architecture
  - reliability
---

# Concurrency, Idempotency & Offline

## Idempotency

- Every client-originated mutation sends an `idempotencyKey` (a UUID created on the device **when the user acts**, not when the request is sent).
- There is a domain-level unique constraint per entity: `Order`, `OrderPayment`, `Refund`, `Shift`, `CashMovement`, `StockTransfer`, `StockLedgerEntry`, plus the attendance `clockInKey` / `clockOutKey`. All are scoped by `tenantId`.
- The generic `IdempotencyRecord` stores `requestHash` and `response`:
  - Same key and same hash → return the stored response (a safe replay).
  - Same key and a **different** hash → `409 Conflict`. This exposes client bugs instead of silently merging.
  - `IN_PROGRESS` older than the timeout → may be retaken under row lock.

## Locking strategy

| Hot spot | Mechanism |
| --- | --- |
| Stock deduction | `SELECT ... FROM "StockLevel" WHERE branchId, productId IN (...) ORDER BY productId FOR UPDATE`. A deterministic lock order prevents deadlocks. Negative stock is blocked unless `allowNegativeStock` |
| Receipt number / grand total | `UPDATE "Terminal" SET lastReceiptNumber = lastReceiptNumber + 1 ... RETURNING` inside the checkout transaction. It is gap-free because it rolls back with the transaction |
| Order completion | `SELECT ... FROM "Order" WHERE id FOR UPDATE`, then recompute captured payments |
| Shift open | Partial unique index allows one `OPEN` per terminal |
| Clock-in | Partial unique index allows one open record per staff member |
| Module toggle | Optimistic `version` column (`UPDATE ... WHERE version = $v`) |
| PIN attempts | Atomic `UPDATE ... SET pinFailedCount = pinFailedCount + 1 ... RETURNING` |

## Webhook vs. client polling race

```mermaid
sequenceDiagram
  participant POS
  participant API
  participant PayMongo
  POS->>API: create gateway payment (key K)
  API->>PayMongo: create intent (idempotency K)
  API-->>POS: QR / checkout URL (PENDING)
  par webhook
    PayMongo->>API: payment.paid (signed)
    API->>API: verify HMAC, insert PaymentWebhookEvent (unique event id)
    API->>API: tx: lock payment, PENDING→CAPTURED, try complete order
  and poll
    POS->>API: poll status
    API->>PayMongo: GET intent
    API->>API: same transition function (no-op if already CAPTURED)
  end
```

- There is one transition function. Both paths call it under `FOR UPDATE` on the payment. Transitions out of a terminal state are no-ops.
- Webhook dedupe uses `@@unique([provider, providerEventId])`.
- A webhook that arrives **after** the POS timed out (`EXPIRED`/`CANCELLED`) with a captured charge still records the capture and flags it for automatic refund or manager review. Money is never ignored.

## Offline (Phase 5)

- **Allowed offline:** cash sales, manual transfer logging, receipt printing, attendance punches, parked orders.
- **Blocked offline:** creating gateway payment intents, because no QR can be issued.
- The outbox in IndexedDB is replayed **in FIFO order per terminal**, with exponential backoff and jitter. Each item is idempotent, so replays are safe.
- **Receipt numbers for offline sales** are assigned by the server at sync time. Until then the receipt prints a provisional local number. ==This needs your decision in Phase 5==, because BIR expects the OR at the point of sale.
- Server-side conflicts during replay (for example, stock went negative) are accepted for sales that already happened, because the goods physically left. They are flagged in the activity log for review rather than rejected.
