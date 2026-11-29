# Tallyo

**Every sale, shift, and ledger in one tally.**

Tallyo is a multi-tenant, cloud point-of-sale (POS) system for Philippine businesses: cafés, restaurants, retail, gadget shops and services. It runs in the browser on any tablet or PC, keeps selling when the internet drops, and gets Philippine tax rules right.

## Features

**Register (`/pos`)**
- Touch-first checkout with a product grid, barcode scanning, modifiers and add-ons
- 12% VAT (inclusive or exclusive) and the Senior Citizen / PWD 20% discount with VAT exemption, including the proportional method for shared meals, cent-exact
- Split payments: cash (with change), QR Ph via PayMongo, and bank / e-wallet transfers
- Park and resume orders, void and refund (partial or full, tender-aware, restock), and reprint
- Staff PIN lock screen, idle auto-lock, and manager-PIN overrides for restricted actions
- Shifts: opening float, cash in/out, no-sale, blind close with over/short, X and Z readings
- BIR-ready data: gap-free receipt numbers per register and a non-resettable grand total
- Thermal receipt and kitchen-ticket printing (ESC/POS over WebUSB / Web Serial), cash-drawer kick, and a print-dialog fallback
- Offline cash selling with an IndexedDB outbox that replays idempotently (never charges twice)
- Clock-in, breaks and clock-out at the register

**Back office (`/admin`)**
- Dashboard: net sales, VAT, discounts, refunds, voids, payment mix, best sellers, low stock
- Orders, products and categories, inventory with an append-only stock ledger, reorder points
- Shift and Z-reading history, staff and roles (anti-privilege-escalation), attendance, and an activity log
- Terminals (pairing and revoking), the module switchboard per plan, settings, and encrypted PayMongo keys

**Accounts**
- Self-service sign-up with email verification (Supabase Auth), then business onboarding
- Login, resend confirmation, and forgot / reset password, with a strong password policy and show/hide toggle

## Tech stack

| Layer | Choice |
|---|---|
| App | Next.js 15 (App Router), React 19, TypeScript (strict) |
| UI | Tailwind CSS v4, Radix Dialog, Lucide icons, Inter |
| Database | PostgreSQL on Supabase, Prisma 6 |
| Auth | Supabase Auth (owners / managers), device tokens + hashed PINs (registers) |
| Payments | PayMongo (QR Ph) behind a gateway adapter |
| Money | decimal.js: half-up per line, 2 dp, never floats |
| Hosting | Vercel (`sin1`) + Supabase (Singapore) |

### Integrity enforced by the database
Row Level Security per tenant, append-only triggers (stock ledger, activity log, readings, cash movements), immutable completed orders, non-decreasing receipt counters, and CHECK constraints. See `prisma/sql/rls.sql`, which is shipped as migration `00000000000001_rls_and_integrity`.

## Getting started (local demo, no Supabase needed)

Requires Node 20.11+ and pnpm 10.

```bash
pnpm install
pnpm dev:seed      # creates an embedded Postgres in .pglite/ with a demo café, and prints a device token
pnpm dev           # http://localhost:3000
```

- **Back office:** `/admin/login`, with email `owner@demo.local` and password `246810` (the owner PIN; demo mode only)
- **Register:** `/pos/setup`, then paste the printed device token. Staff PINs: Owner 246810 · Manager 8642 · Cashier 1357
- **Sign-up in demo mode** shows the verification link on screen instead of emailing it.

## Scripts

| Command | What it does |
|---|---|
| `pnpm dev` | Start the dev server |
| `pnpm dev:seed [--reset]` | Create or reset the local demo database |
| `pnpm build` / `pnpm start` | Production build / serve |
| `pnpm test` | Unit and integration tests (Vitest, real Postgres via PGlite) |
| `pnpm typecheck` | TypeScript check |
| `pnpm db:deploy` | Apply migrations (tables + RLS) to the database in `DIRECT_URL` |

## Deployment

See **[docs/Deploy.md](docs/Deploy.md)** for the full checklist:
- Supabase project, Auth settings, email templates and custom SMTP
- `pnpm db:deploy`
- Vercel environment variables
- Smoke test after the first deploy

Copy `.env.example` to `.env` for the variable names. Never commit real values.

## Project layout

```
src/app/            routes: landing, /signup, /admin (back office), /pos (register), /api
src/domain/         pure logic: money, pricing (VAT, SC/PWD), modules/plans, RBAC, stock, readings
src/server/         services, auth, idempotency, payments (PayMongo), security
src/components/     UI: register, back office, printing, offline outbox
prisma/             schema, migrations, rls.sql
supabase/templates/ branded confirmation and reset emails
docs/               architecture notes (Obsidian vault) and Deploy.md
tests/              domain, server and integration tests
```

## Status

- Not yet BIR-accredited. Receipts are marked "not valid for claim of input tax".
- The Terms and Privacy pages are drafts pending legal review (Data Privacy Act, RA 10173).
- Plan prices are to be announced.
