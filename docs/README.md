---
title: Integrated POS — Architecture Vault
tags:
  - moc
  - architecture
---

# Integrated POS — Architecture Vault

Open this `docs/` folder as an Obsidian vault. Start here.

> [!abstract] What this is
> A multi-tenant, business-agnostic POS SaaS for the Philippines (BIR-ready data, 12% VAT, SC/PWD).
> **Next.js 15 (App Router) + TypeScript + Prisma + Supabase Postgres.**

## Map of content

- [[Overview]]: problem statement, scope, and the module/capability model
- [[Data Ownership & Trust Boundaries]]: system of record, sessions, RLS
- [[Money, Tax & Rounding]]: VAT, SC/PWD, rounding and refund maths
- [[Concurrency, Idempotency & Offline]]: locks, keys, webhooks and replay
- [[Modules & Plans]]: the plan → module matrix (==for review==), dependencies and presets
- [[DevOps & Supabase]]: environment variables, pooler, migrations, RLS deploy and health checks
- [[Payments - PayMongo]]: merchant setup, payment flow, verified API facts, go-live check
- [[Phase Log]]: what was delivered and verified in each phase

## Source map

| Concern | Location |
| --- | --- |
| Schema | `prisma/schema.prisma` |
| Initial migration | `prisma/migrations/00000000000000_init/` |
| RLS, triggers, CHECKs | `prisma/sql/rls.sql` |
| Money primitives | `src/domain/money/` |
| Pricing / settlement | `src/domain/pricing/` |
| Modules, RBAC, attendance, BOM, readings (pure) | `src/domain/` |
| Services (onboarding, auth, modules, orders, stock, shifts, attendance) | `src/server/services/` |
| Payments (gateway interface, PayMongo, webhook) | `src/server/payments/` |
| Tests (unit + PGlite end-to-end) | `tests/` |
