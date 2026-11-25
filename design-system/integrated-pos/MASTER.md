# Integrated POS — Design System (MASTER)

Source of truth for every POS / back-office screen. Generated with the ui-ux-pro-max skill
(`"point of sale retail checkout touch" --design-system --density 8`), then adjusted where its output
did not fit a cash register (noted below).

## Direction
- **Style:** flat. No gradients, no decorative shadows (shadows only on floating layers: dialogs and toasts). Clean 150–200 ms colour transitions.
- **Density:** dense (8–32 px spacing). Work-tool layout, not a landing page.
- **Modes:** light by default (bright cafés and stores); dark follows `prefers-color-scheme`.

## Colour tokens (`src/app/globals.css`)
| Token | Light | Dark | Use |
|---|---|---|---|
| background | #F8FAFC | #020617 | app canvas |
| card | #FFFFFF | #0E1223 | panels, tiles, dialogs |
| muted | #F1F5F9 | #1A1E2F | secondary buttons, summary boxes |
| muted-foreground | #475569 (7.6:1 on white) | #94A3B8 | helper text |
| border | #CBD5E1 | #334155 | dividers, outline buttons |
| primary | #0F172A | #F8FAFC | selected state, main neutral action |
| **charge** | #047857 + white (5.5:1) | #10B981 + #022C22 | money in / proceed: Charge, Receive, Enter |
| destructive | #B91C1C + white (6.5:1) | #EF4444 + black | void, remove, errors **only** |
| warning | #92400E on #FEF3C7 | #FCD34D on #422006 | offline, no shift, price changed, variance |
| ring | #2563EB | #60A5FA | 3 px focus outline |

> **Deviation from the generator:** it proposed red `#EF4444` as the CTA. Red means "danger" at a register (void, refund), so the main action is emerald and red is reserved for destructive actions.

## Typography
- **Headings and figures:** Rubik 500/600/700. **Body:** Nunito Sans 400/600/700. Both are self-hosted through `next/font`, so they keep working offline.
- Body text is 16 px. Money always uses `.tabular` (tabular numerals).
- **Text sizes:** totals 3xl, change due 6xl, never under 12 px.

## Touch & interaction
- **Touch targets:** at least 44 px everywhere, 48 px (`md`) by default. PIN keys and primary actions are 56–64 px. Grid tiles are 112 px tall.
- **Feedback:** every action shows its state (busy → disabled button and "Saving…"; spinners for QR polling). No hover-only affordances.
- **Barcode scanning:** keyboard-wedge scanners work anywhere outside text fields (fast-burst detection), and also in a dedicated Scan mode.

## Accessibility
- Labels are always visible, never placeholder-only. Errors appear next to the field with `role="alert"`.
- Dialogs are Radix (focus trap, Esc, `aria-labelledby`). Toggles use `role="radio"` / `aria-checked` / `aria-pressed`.
- Icon-only buttons have an `aria-label`; decorative icons have `aria-hidden`.
- `prefers-reduced-motion` turns transitions off.
- PIN digits are never rendered: only dots, plus an `aria-label` with the digit count.

## Pre-delivery checklist
- [x] SVG icons (Lucide), no emoji
- [x] `cursor-pointer` on clickables
- [x] Visible focus states
- [x] Contrast ≥ 4.5:1 for all text pairs above
- [x] Reduced motion respected
- [x] Layout works from 375 px (stacked: catalog above cart) to 1440 px+ (side by side from `lg`)
