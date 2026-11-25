---
title: Phase Log
tags:
  - log
---

# Phase Log

## Phase 1: Foundation (2026-11-25)

**Delivered**
- Next.js 15 App Router scaffold (`src/app`), health route, strict TypeScript config.
- `prisma/schema.prisma`: 44 models with explicit named relations, Decimal precision and indexes on every FK and hot path.
- Initial SQL migration.
- `prisma/sql/rls.sql`: RLS, append-only and immutability triggers, CHECK constraints and partial unique indexes.
- Money engine: VAT inclusive/exclusive, SC/PWD (proportional), promo discounts, cent allocation, settlement, cash change and partial refunds.
- This vault.

**Verified**
- `prisma validate`: valid.
- Vitest: 26 tests passing, including a 300-case deterministic fuzz of the tax-breakdown invariant.
- Migration and `rls.sql` applied to real Postgres (PGlite/WASM). 28 integrity and RLS checks passed, including re-applying `rls.sql`.
- `tsc --noEmit`: clean.

**Open decisions for you**
- [[Modules & Plans]]: approve the plan matrix.
- [[Money, Tax & Rounding#Senior Citizen / PWD (RA 9994 / RA 10754)]]: confirm the proportional method with your accountant.
- [[Concurrency, Idempotency & Offline#Offline (Phase 5)]]: decide how receipt numbers work for offline sales.

## Phase 2: Core services (2026-11-25)

**Delivered** (`src/server/`, `src/domain/`)
- **Onboarding:** `provisionTenant` turns a preset and plan into a tenant, settings, three system roles, an owner with a hashed PIN, a branch, units, conversions, starter categories and module rows. It reports modules that were skipped because the plan doesn't include them.
- **Modules:** a data-driven catalog with plan matrix, dependencies and presets. `setModuleEnabled` locks the tenant's module rows, checks entitlement and dependencies, uses an optimistic version, and logs the change. `applyPlanChange` disables lost modules without deleting data. `requireModule` refuses new operations when a module is off.
- **Auth:**
  - Device pairing stores only a hash of the token.
  - PIN login uses scrypt with a pepper. Lockout counting is a single atomic `UPDATE`, and an expired lock starts a fresh window.
  - Staff sessions are HMAC-signed, bound to the terminal, and re-read the role on every request.
  - `authorize()` handles manager-PIN overrides (no self-approval).
- **Audit:** `logActivity` records actor and approver inside the same transaction as the business change.
- **Idempotency:** `withIdempotency` keeps the record and the mutation in one transaction. A replay returns the stored result, and reusing a key with a different payload returns 409.
- **Checkout:**
  - Carts are priced from catalog snapshots, with modifier min/max rules, price override, discounts and SC/PWD beneficiaries. Serial numbers are reserved when the order is created.
  - Cash, manual and gateway payments. Completion assigns the receipt number, adds to the grand total, and deducts recipe/modifier stock with UoM conversion, all in one transaction.
  - Void within the same shift needs a manager PIN; it reverses cash through a drawer movement and returns stock.
  - Partial and full refunds take amounts by cumulative differencing, allocate to tenders newest first, and restock in proportion.
- **Stock:** `applyStockMovements` locks rows in a deterministic order and writes an append-only ledger with a running balance.
- **Shifts:** open, cash in/out and no-sale drawer opens, a **blind** close (variance shown only to permitted staff), and X/Z readings with BIR-style receipt range and grand totals.
- **Attendance:** PIN punches; offline punches accepted up to 72 h old; IP and geofence checks; schedule matching; late, undertime and overtime.
- **PayMongo:** adapter, encrypted credentials, and a signed webhook at `/api/webhooks/paymongo/[tenantId]`. See [[Payments - PayMongo]].
- **Routes:** `/api/ready` checks the database with a 2 s timeout.

**Verified**
- 70 tests passing:
  - 55 unit tests (pricing, modules, attendance, BOM, readings, crypto, PayMongo signatures and HTTP shape).
  - A 15-step **end-to-end test running the real services on real Postgres (PGlite)**, with the migration and `rls.sql` applied.
- The end-to-end run covers onboarding, PIN lockout, recipe checkout with split cash (₱284.00 → VAT ₱30.43; beans 1000→928 g, milk 1000→600 ml), idempotent replay and mismatch, trigger protections, partial refund with restock, SC/PWD ₱112→₱80, manager-override void, a signed webhook completing a QR sale with dedupe, a gateway refund through webhook, module dependency rules, a blind close (expected ₱1,334 vs counted ₱1,330 → −₱4), a Z reading (GT ₱700, net ₱334), attendance, plan downgrade, and RLS isolation across two tenants.
- `tsc --noEmit` is clean, and `next build` succeeds.

**Known limits**
- PGlite is single-connection, so the row-lock *contention* paths (two terminals selling the last item at the same moment) are reasoned and coded but not stress-tested. Run the suite against a real Supabase branch database before go-live.
- PayMongo payload details where their docs disagree are handled both ways; confirm with a dashboard test webhook (see [[Payments - PayMongo]]).
- Readings: refunds reduce `netSales` and `vatAmount`. The vatable/exempt/zero-rated buckets are not split per refund, so refunds appear as their own line.
