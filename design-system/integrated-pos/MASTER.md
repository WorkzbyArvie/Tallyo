# Integrated POS — Design System (MASTER)

Source of truth for every screen. **Direction: "Orbit"**, an OLED-dark SaaS look with a neon-lime accent, chosen by the owner from a reference template. It was checked with the ui-ux-pro-max skill (style match: *Dark Mode (OLED)*: deep black, minimal glow, text ≥ 7:1, visible focus). Only the visual language is borrowed; all names and copy are our own.

## Direction
- **Theme:** dark only (`color-scheme: dark`). A deep-black canvas; surfaces are slightly lifted near-black with hairline borders.
- **Brand surfaces** (landing, sign-in, device setup, lock screen) use `.bg-orbit`: a faint 56 px grid and a soft lime radial glow from the top.
- **Effects:** `.glass` (blur panels: nav, mockups) and `.glow-lime` (status pills, the highlighted plan). Glow is used sparingly, never on work surfaces like the cart or tables.
- **Shape:** pill buttons (`rounded-full`), 1 rem cards (`rounded-lg`), 1.5 rem hero panels.

## Colour tokens (`src/app/globals.css`)
| Token | Value | Use |
|---|---|---|
| background | #050605 | canvas |
| card | #0C0F0C | panels, tiles, dialogs |
| muted | #151915 | secondary fills |
| muted-foreground | #9AA39A (≈ 7:1 on bg) | helper text |
| border / input | #222822 / #3A433A | hairlines / field borders |
| primary | #F4F6F3 on #050605 | main neutral action (white pill) |
| **charge** | #A3E635 + #0B1400 | money in / proceed: Charge, Receive, Get started; the accent |
| destructive | #F87171 + #140000 | void, refund, remove **only** |
| warning | #FCD34D on #2A2006 | offline, no shift, variance |
| ring | #BEF264 | 3 px focus outline |

`.text-gradient-lime` (#D9F99D → #A3E635 → #6EE7B7) is used for one highlighted phrase per headline only.

## Typography
- **Inter** 300–700, self-hosted with `next/font`, so it works offline.
- Headlines are tight (`tracking-[-0.03em…-0.04em]`), with a second line in muted grey.
- Eyebrows: 12 px, uppercase, `tracking-[0.2em]`, lime.
- Money always uses `.tabular`.

## Kept from the previous system (functional rules)
- Touch targets are at least 44 px, 48 px by default; primary register actions are 56–64 px.
- Red is for destructive actions only. Lime is the "money in" action.
- Accessibility:
  - Visible labels, and errors next to the field.
  - Radix dialogs.
  - `aria-*` on toggles.
  - Reduced motion is respected.
  - PIN digits are never rendered.

## Pre-delivery checklist
- [x] SVG icons (Lucide), no emoji
- [x] Contrast ≥ 4.5:1 for all text, ≥ 7:1 for body
- [x] Visible focus ring (lime, 3 px)
- [x] Reduced motion respected
- [x] Responsive from 375 px
