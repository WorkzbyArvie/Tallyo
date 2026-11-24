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
