---
title: Overview
tags:
  - architecture
---

# Overview

## Problem

A single POS product has to run a café, a full-service restaurant, a convenience store, a gadget shop or a service/appointment business. It must not fork the code per business type, and it must keep money, stock and audit data exact enough for BIR reporting and shift accountability.

## Core idea: capabilities, not business types

The business type (`BusinessPreset`) is used **only once**, at onboarding, to provision:

1. `TenantModuleConfig` rows (one per `ModuleKey`, enabled or disabled),
2. `TenantSettings` defaults (price mode, POS layout, idle lock),
3. starter categories, units of measure and system roles.

After that, every workflow asks *"is module X enabled?"* and never *"is this a café?"*. See [[Modules & Plans]].

> [!warning] Rule
> `if (tenant.preset === ...)` is forbidden outside the onboarding seeder.

## Scope

| In scope (Phases 1–5) | Deferred / external |
| --- | --- |
| Multi-tenant catalog, orders, split payments, refunds and voids | BIR CAS/PTU accreditation (merchant's own process) |
| VAT inclusive/exclusive, SC/PWD, promo discounts | E-invoicing (EIS) transmission |
| Stock ledger, recipes/BOM, transfers, serials | Purchase orders / supplier AP |
| Shifts, blind close, X/Z readings | Payroll computation (attendance data only) |
| Staff PIN, RBAC, manager override, attendance | Loyalty programs |
| PayMongo (QR Ph, e-wallets, cards), cash, manual transfer | Other gateways (they plug into the same adapter interface) |
| Offline queue, ESC/POS over WebUSB/Web Serial | Native mobile apps |

## Order lifecycle

```mermaid
stateDiagram-v2
  [*] --> OPEN
  OPEN --> PARKED
  PARKED --> OPEN
  OPEN --> PARTIALLY_PAID: first CAPTURED payment < total
  OPEN --> COMPLETED: captured >= total
  PARTIALLY_PAID --> COMPLETED: captured >= total
  OPEN --> VOIDED
  PARKED --> VOIDED
  PARTIALLY_PAID --> VOIDED: captured payments reversed
  COMPLETED --> VOIDED: same shift, manager PIN
  COMPLETED --> PARTIALLY_REFUNDED
  PARTIALLY_REFUNDED --> REFUNDED
  COMPLETED --> REFUNDED
```

- Lines can be edited **only** in `OPEN` or `PARKED`. A DB trigger enforces this (see [[Data Ownership & Trust Boundaries#Database-enforced invariants]]).
- `COMPLETED` is set in the **same transaction** that assigns the receipt number, increases the terminal grand total and writes the stock ledger.

## Payment lifecycle

```mermaid
stateDiagram-v2
  [*] --> PENDING
  PENDING --> CAPTURED
  PENDING --> FAILED
  PENDING --> EXPIRED
  PENDING --> CANCELLED
  CAPTURED --> PARTIALLY_REFUNDED
  CAPTURED --> REFUNDED
  PARTIALLY_REFUNDED --> REFUNDED
```

Cash and manual-transfer payments are created directly as `CAPTURED`. Gateway payments start as `PENDING` and only a **verified webhook** (or a verified poll of the provider API) moves them on.
