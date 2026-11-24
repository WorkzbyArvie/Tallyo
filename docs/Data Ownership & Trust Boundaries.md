---
title: Data Ownership & Trust Boundaries
tags:
  - architecture
  - security
---

# Data Ownership & Trust Boundaries

## Source of truth

| Data | Owner | Notes |
| --- | --- | --- |
| Everything durable | **Supabase Postgres** | System of record |
| Catalog, active modules and shift context on the terminal | IndexedDB cache | Read-only copy, refreshed on reconnect |
| Offline mutations | IndexedDB **outbox** | Each item carries an `idempotencyKey` and is replayed in order |
| Sold items, prices and taxes | `OrderLineItem` / `OrderLineModifier` snapshots | Never joined back to `Product` for reports |
| Stock on hand | `StockLedgerEntry` (append-only) | `StockLevel` is a projection updated in the same transaction |
| Gateway secrets | `GatewayCredential` (envelope-encrypted) | Decrypted only in server memory |

## Sessions

```mermaid
flowchart LR
  Owner[Owner / Manager] -- Supabase Auth email --> BO[Back-office]
  Device[Terminal device] -- pairing code, then device token (SHA-256 stored) --> T[Terminal session]
  T -- 4–6 digit PIN --> S[Staff session]
  S -- manager PIN per action --> A[Approval token: single action, about 60 s]
```

1. **Terminal session:** a long-lived device token, created when an owner pairs the device. Only `sha256(token)` is stored (`Terminal.deviceTokenHash`). It identifies tenant, branch and terminal. It **never** grants staff permissions on its own.
2. **Staff PIN session:** short-lived and bound to the terminal. The PIN is hashed with scrypt, a per-staff salt and a server pepper (`PIN_PEPPER`). After `pinMaxAttempts` failures the account is locked until `pinLockedUntil`. The counter update is atomic (`UPDATE ... RETURNING`). The client auto-locks after `idleLockSeconds` of no input.
3. **Manager override:** the restricted action carries a manager PIN. The server verifies it, checks that the manager has the permission, and records both `actorStaffId` and `approverStaffId`.
4. **Back-office:** Supabase Auth JWT → `Staff.authUserId` → tenant.
5. **Webhooks:** no session. Trust comes **only** from the HMAC signature with the tenant's webhook secret, checked against the raw body with a constant-time comparison and a timestamp tolerance.

> [!danger] The server derives tenant/branch/terminal from the session, never from the request body.

## Tenant isolation: two layers

1. **Service layer (primary):** Prisma connects as the table owner, which bypasses RLS. Every query is built from a `TenantContext` taken from the verified session. Repositories require it as an argument.
2. **Postgres RLS (backstop):** `prisma/sql/rls.sql`
   - `anon`: no access.
   - `authenticated`: **read-only** access to its own tenant's rows (through `current_tenant_ids()`).
   - Secret and internal tables (`GatewayCredential`, `PaymentWebhookEvent`, `IdempotencyRecord`) are revoked completely.
   - `Staff.pinHash` is hidden through column-level grants.

## Database-enforced invariants

These hold even if application code has a bug. They were verified in real Postgres (PGlite) during Phase 1.

- Append-only: `StockLedgerEntry`, `StaffActivityLog`, `ShiftReading`, `CashMovement`.
- Lines, modifiers and discounts of a non-`OPEN`/`PARKED` order are immutable. The only exception is that `quantityRefunded` may increase.
- Money columns, receipt number, VAT rate and price mode of a completed order are frozen.
- Terminal receipt/void/refund sequences, Z counter and grand total never decrease.
- `lineTotal = vatableSales + vatAmount + vatExemptSales + zeroRatedSales` (CHECK constraint).
- Payment CHECKs: `changeGiven = tendered - applied`, no change on non-cash, `refunded <= applied`.
- Only one `OPEN` shift per terminal, and only one open attendance record per staff member (partial unique indexes).

## Secrets

- **Envelope encryption:** each credential gets a random 256-bit DEK and is encrypted with AES-256-GCM. The DEK is wrapped by the KEK identified by `KEK_V{n}`. Rotating keys means re-wrapping DEKs; the ciphertext is not re-encrypted. KEKs can later move to a KMS without a schema change (`kekVersion`).
- Nothing secret uses the `NEXT_PUBLIC_` prefix. `.env` is gitignored, and `.env.example` only ever holds placeholders.
