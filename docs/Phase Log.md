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
- ~~Offline receipt numbers~~: decided in Phase 5 (assigned at sync), see [[Concurrency, Idempotency & Offline]].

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

## Phase 3: POS terminal UI (2026-11-25)

**Delivered**
- Design system: `design-system/integrated-pos/MASTER.md`. It was generated with ui-ux-pro-max and adjusted: emerald for "Charge", red only for destructive actions, and fonts self-hosted for offline use.
- Tailwind v4 with shadcn-style components (`src/components/ui`) built on Radix Dialog.
- **Terminal API** (`/api/pos/*`):
  - httpOnly, SameSite=strict device and staff cookies, plus an origin check on every mutating request.
  - zod validation; money travels as decimal strings.
  - Endpoints: bootstrap, session (PIN login and lock), orders, park, payments, void, refund, gateway polling and cancel, shift actions, attendance.
- **Register** (`/pos`):
  - Lock screen with staff tiles and a PIN pad (keyboard works too). Clock in/out and breaks happen on the same screen.
  - Idle auto-lock.
  - Grid mode (categories, search) and Scan mode, plus keyboard-wedge scanner detection anywhere on the screen.
  - Modifier picker that enforces each group's min/max.
  - Cart with live pricing from the **same** pricing engine as the server. Line edit covers quantity, line discount, price change with reason, and note.
  - Order discount, and Senior Citizen/PWD with name and ID per diner plus total diners.
  - Park and resume, and an open-orders list with void.
  - Split payment: cash quick-tender buttons and a large change-due display; QR Ph with a 3 s poll and cancel; bank/e-wallet with a reference number. Partly-paid orders stay open.
  - Manager override modal that appears whenever the server answers `requiresOverride`.
  - Shift actions: open with float, cash in/out with reason codes, no-sale, X reading, and a **blind** close counted by denomination.
- Device pairing page `/pos/setup`.
- **Local demo:** `pnpm dev:seed` creates a demo café in an embedded Postgres (`.pglite/`, gitignored), then `pnpm dev`. It doesn't touch Supabase.

**Verified**
- `tsc` is clean, the 70 tests pass, and `next build` succeeds.
- A live HTTP smoke test against the dev server confirmed:
  - Pairing, bootstrap, wrong PIN refused, PIN login.
  - "Open a shift first" enforced; shift opened.
  - 2 × Latte 16 oz + extra shot = ₱410.00 with VAT ₱43.93; ₱1,000 cash → ₱590 change, receipt no. 1, status COMPLETED.
  - zod errors are readable; a cashier void returns `requiresOverride`; cross-origin POST is blocked; lock clears the session.

**Not verified**
- Visual and touch QA in a real browser. I have no browser tool in this session, so the screens were checked by type-checking and API flows only. Please run `pnpm dev:seed && pnpm dev` and click through `/pos`.

**Deferred**
- Refund UI on the register (needs an order-history screen). This is Phase 4 back-office; the API already exists.
- Receipt printing and drawer kick (Phase 5).
- Offline selling (Phase 5). The register blocks Charge while offline instead of failing midway.

## Phase 4: Back office (2026-11-26)

**Delivered** (`/admin`)
- **Sign-in:** the server exchanges email and password with Supabase Auth (password grant), then issues its own HMAC-signed httpOnly cookie (8 h). The role is re-read on every request. Local demo only: the owner PIN stands in for the password.
- **Dashboard:** net sales, transactions, average ticket, VAT, discounts, refunds, voids, payment methods, best sellers, open shifts, low stock and failed gateway refunds.
- **Orders:** filter by day and status, search by receipt or order number. The detail page shows lines, overrides, discounts, payments, refunds and void info.
- **Inventory:** on-hand per branch, an append-only ledger, and restock, spoilage or count adjustments (idempotent). Reorder points can be set per item.
- **Shifts & readings:** X and Z readings with the grand total, and shifts with over/short (shown only with `shift.view_expected_cash`).
- **Staff:**
  - Add staff, change role, branches or status, reset a PIN, unlock a locked PIN.
  - Nobody can assign a role with more access than their own, edit someone above them, or suspend or demote themselves.
  - PINs are never logged.
- **Attendance** (per-staff totals) and the **activity log** (filter by type, staff, day; sensitive actions highlighted).
- **Terminals:** add a register (token shown once, with one-click "use this browser as the register"), revoke, and see last seen, receipt counter, Z count and grand total.
- **Modules:** a switchboard with plan entitlement, dependencies and optimistic versioning. Turning a module off is non-destructive.
- **Settings:** business name and TIN, receipt header and footer, auto-lock, PIN lockout, blind close, negative stock. PayMongo keys are encrypted on save and never returned; the webhook URL is shown for copying.
- **Register additions:** order history (today and yesterday, or a search) with reprint and **refund** (pick quantities, reason, restock; the manager PIN appears if needed; the result shows how the money goes back), and a **Z reading** button once the shift is closed.

## Phase 5: Hardware & offline (2026-11-26)

**Delivered**
- **Printing:** one receipt model rendered both to ESC/POS (WebUSB or Web Serial; 58/80 mm; bold, double size, cut) and to an HTML print-dialog fallback.
  - The receipt carries BIR fields (TIN, receipt number, VAT breakdown, SC/PWD name, ID and signature, sold-to lines) and the "not valid for claim of input tax" disclaimer, because the system is not accredited.
  - Kitchen tickets (Kitchen module), reprints, and auto-print.
  - Drawer kick on cash sales, No sale and cash refunds.
  - Printer settings are saved per device.
- **Offline selling:** see [[Concurrency, Idempotency & Offline#Offline (Phase 5, built)]].

**Verified**
- `tsc` is clean, **83 tests** pass (13 new: receipt layout and ESC/POS bytes; back-office services end to end on Postgres), and `next build` succeeds.
- A live HTTP smoke test against the dev server confirmed:
  - Admin redirect and login, including a wrong password.
  - All 10 admin pages render with no error markers.
  - Terminal create and duplicate-code 409; staff create; module toggle; settings save.
  - The gateway key prefix is validated and secrets are never echoed.
  - Cross-origin requests are blocked.
  - One-click pairing works. Sell, refund (cash tender ₱95), Z reading blocked while open and then #1 after close.
  - An offline replay with the same keys twice produced one order and one receipt number.
  - Activity log, and sign-out.
  - One bug was found and fixed: order history returned BigInt values the JSON response could not encode.

**Not verified (needs you)**
- Visual and touch QA in a real browser, and real printers and drawers: the WebUSB/Serial byte stream is tested, but not against a physical device.
- Real Supabase Auth login: it is coded against the documented password-grant endpoint but has not been called.
- Offline mode in a browser: toggle DevTools → Network → Offline on `/pos`.
