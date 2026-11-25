---
title: DevOps & Supabase
tags:
  - devops
---

# DevOps & Supabase

## Environment

Copy `.env.example` to `.env` (gitignored). Use placeholders only in `.env.example`.

| Var | Used by | Notes |
| --- | --- | --- |
| `DATABASE_URL` | app runtime | **Transaction pooler, port 6543**, and must include `?pgbouncer=true&connection_limit=1` |
| `DIRECT_URL` | `prisma migrate` only | Direct connection on port 5432 |
| `NEXT_PUBLIC_SUPABASE_URL` / `_ANON_KEY` | browser | Safe to expose; RLS protects the data |
| `SUPABASE_SERVICE_ROLE_KEY` | server only | Bypasses RLS. Never import it in client code |
| `KEK_CURRENT_VERSION`, `KEK_V{n}` | server | Envelope encryption KEKs |
| `PIN_PEPPER` | server | PIN hash pepper. Rotating it invalidates all PINs, so treat it as permanent |
| `SESSION_SECRET` | server | HMAC key for staff PIN sessions. Rotating it logs every staff member out |

> [!warning] Why `pgbouncer=true`
> Supavisor in transaction mode does not support prepared statements across transactions. Without the flag Prisma fails intermittently with `prepared statement "s0" already exists`. `connection_limit=1` suits serverless functions.

## Migrations

```bash
pnpm db:validate                 # schema check (no DB)
pnpm exec prisma migrate deploy  # uses DIRECT_URL
psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/sql/rls.sql   # idempotent; re-run after every migration
```

- Migrations are **expand → migrate → contract** to keep deploys zero-downtime. Never drop or rename a column in the same release that stops using it.
- The initial migration was generated with `prisma migrate diff --from-empty`.
- `rls.sql` is re-runnable and was verified twice in a row in Phase 1.

## Build & deploy

- `pnpm build` = `prisma generate && next build`.
- Health: `GET /api/health` (liveness) and `GET /api/ready` (readiness: DB `SELECT 1` with a 2 s timeout, returning 503 if unreachable).
- Tests: `pnpm test` runs unit tests and the end-to-end suite on PGlite. It needs no database and ignores your `.env` secrets.
- Prisma is in `serverExternalPackages`, so it is not bundled into server chunks.

## Logging & telemetry (Phase 2)

- Structured JSON logs (`level`, `msg`, `tenantId`, `requestId`, `idempotencyKey`, `durationMs`). Secrets and PINs are never logged.
- Business audit lives in `StaffActivityLog`. Operational logs go to stdout or the platform log drain.

## Versions (pinned)

Next 15.5, React 19, Prisma 6.19, TypeScript 5.9, Vitest 3.2, decimal.js 10.6, pnpm 10. Prisma 7+ changes datasource configuration; upgrade it deliberately and separately.
