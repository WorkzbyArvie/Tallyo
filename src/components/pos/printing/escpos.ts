import { layout, type PrintDoc } from "./receipt";

/**
 * Minimal ESC/POS encoder (Epson-compatible; works with most 58/80 mm thermal printers
 * sold in PH such as Xprinter, Rongta, Epson TM-T82). Text is ASCII after layout().
 */
const ESC = 0x1b;
const GS = 0x1d;

export function encodeEscPos(doc: PrintDoc, width: number): Uint8Array {
  const out: number[] = [ESC, 0x40]; // initialize
  out.push(ESC, 0x74, 0x00); // code page 437
  for (const line of layout(doc, width)) {
    out.push(ESC, 0x45, line.bold ? 1 : 0); // bold on/off
    out.push(GS, 0x21, line.big ? 0x11 : 0x00); // double width+height / normal
    for (let i = 0; i < line.text.length; i++) out.push(line.text.charCodeAt(i) & 0x7f);
    out.push(0x0a);
  }
  out.push(ESC, 0x45, 0, GS, 0x21, 0);
  out.push(ESC, 0x64, 4); // feed 4 lines past the cutter
  out.push(GS, 0x56, 0x42, 0x00); // partial cut
  if (doc.kick) out.push(...DRAWER_KICK);
  return Uint8Array.from(out);
}

/** ESC p m t1 t2: pulse drawer pin 2 (most drawers), 50 ms on, 500 ms off. */
export const DRAWER_KICK = [ESC, 0x70, 0x00, 0x19, 0xfa] as const;

export function drawerKickBytes(): Uint8Array {
  return Uint8Array.from([ESC, 0x40, ...DRAWER_KICK]);
}
