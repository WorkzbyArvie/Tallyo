---
title: Modules & Plans
tags:
  - architecture
  - modules
  - review
status: proposed
---

# Modules & Plans

> [!todo] Please review
> This is my **proposed** matrix. It will be stored as data in Phase 2, so changing it does not require a code change.

## Plan → modules (cumulative)

| Module | STARTER | GROWTH | PRO | ENTERPRISE |
| --- | :-: | :-: | :-: | :-: |
| POS_CORE | ✅ | ✅ | ✅ | ✅ |
| CASH_PAYMENTS | ✅ | ✅ | ✅ | ✅ |
| MANUAL_DIGITAL_PAYMENTS | ✅ | ✅ | ✅ | ✅ |
| MODIFIERS | ✅ | ✅ | ✅ | ✅ |
| BARCODE_SCAN | ✅ | ✅ | ✅ | ✅ |
| INVENTORY | ✅ | ✅ | ✅ | ✅ |
| SHIFT_MANAGEMENT | ✅ | ✅ | ✅ | ✅ |
| CUSTOMERS | ✅ | ✅ | ✅ | ✅ |
| OFFLINE_MODE | ✅ | ✅ | ✅ | ✅ |
| ONLINE_GATEWAY_PAYMENTS | add-on | ✅ | ✅ | ✅ |
| RECIPES_BOM | add-on | ✅ | ✅ | ✅ |
| ATTENDANCE | add-on | ✅ | ✅ | ✅ |
| TABLE_MANAGEMENT | add-on | ✅ | ✅ | ✅ |
| SERIAL_TRACKING | add-on | ✅ | ✅ | ✅ |
| KITCHEN_DISPLAY | — | add-on | ✅ | ✅ |
| APPOINTMENTS | — | add-on | ✅ | ✅ |
| MULTI_BRANCH | — | — | ✅ | ✅ |
| STOCK_TRANSFERS | — | — | ✅ | ✅ |
| API_ACCESS | — | — | — | ✅ |

- **add-on** means it can be unlocked through `TenantModuleAddOn` without changing plan.
- **—** means a plan upgrade is required.

## Dependencies (`dependsOn`)

```mermaid
flowchart LR
  POS_CORE --> everything[all other modules]
  INVENTORY --> RECIPES_BOM
  INVENTORY --> SERIAL_TRACKING
  INVENTORY --> STOCK_TRANSFERS
  MULTI_BRANCH --> STOCK_TRANSFERS
```

- Enabling a module requires all of its dependencies to be enabled. The service reports which are missing; it does not enable them silently.
- Disabling a module is blocked while an **enabled** module depends on it.
- `POS_CORE` cannot be disabled, and **at least one payment module** must stay enabled.
- Disabling is **non-destructive**: it only hides routes and skips hooks for new operations. Historical data and reports stay intact.
- **Plan downgrade:** modules no longer entitled are disabled automatically (non-destructively) at period end, and each one is logged as `MODULE_DISABLED` with a `reason: plan_downgrade` metadata entry.

## Preset defaults (applied within the plan's entitlement)

| Preset | Enabled at signup (beyond POS_CORE, CASH, SHIFT) |
| --- | --- |
| Café / QSR | MODIFIERS, INVENTORY, RECIPES_BOM, KITCHEN_DISPLAY, ONLINE_GATEWAY, ATTENDANCE, OFFLINE |
| Full-Service Restaurant | above + TABLE_MANAGEMENT |
| Retail / Convenience | BARCODE_SCAN, INVENTORY, CUSTOMERS, OFFLINE |
| Gadget / Electronics | BARCODE_SCAN, INVENTORY, SERIAL_TRACKING, CUSTOMERS, MANUAL_DIGITAL |
| Service / Appointment | APPOINTMENTS, CUSTOMERS, MANUAL_DIGITAL |
| Custom Hybrid | (none beyond the base): the owner picks in Settings → Modules |

If a preset's default isn't entitled on the chosen plan, it is skipped and listed in the onboarding summary as *"available on GROWTH"*.
