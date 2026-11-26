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

## Offline (Phase 5, built)

- **Allowed offline:** cash sales paid in full, receipt printing (marked OFFLINE SALE with an `OFF-xxxxxxxx` reference), drawer kick.
- **Blocked offline:** QR/gateway and bank payments, price overrides, anything that needs a manager PIN or discount permission the cashier lacks, serial-numbered items, resuming saved orders, opening, closing or reading a shift, refunds, voids, and clock-in.
- **Storage:** IndexedDB holds the last bootstrap (catalog, staff list, settings, open shift), the signed-in cashier, and the outbox. A network-first service worker (`public/sw.js`) keeps the `/pos` shell loadable after a reload.
- **Replay:** the outbox is sent in FIFO order, single-flight: on reconnect, every 30 s, before an online lock, or with *Send now*. Each sale carries two idempotency keys (create order, cash payment), so a replay never duplicates. Network, 5xx and expired-session errors leave the entry pending. Other 4xx answers mark it *failed*, with Retry or Remove for a manager. If a price changed in the meantime the sale stays partly paid and is marked *review*.
- **Stock:** replayed sales may take stock negative (`offline: true` plus the OFFLINE_MODE module), because the goods already left.
- **Attribution:** while offline, only the cashier who holds the server session can unlock. They use a device-local PBKDF2 PIN verifier saved at their last online sign-in. A lock while offline keeps the server session so the sales sync under the right person. The order note also records `Offline sale OFF-… by <name>`.
- **Receipt numbers (decision made, change if your accountant disagrees):** offline sales get **no** official receipt number on the device. The server assigns the next gap-free per-terminal number at sync. The printed slip shows the offline reference and says the number is assigned on reconnect. This keeps the BIR sequence strictly sequential and gap-free across terminals and devices. The alternative, pre-allocated number blocks per device, risks gaps and duplicates.
