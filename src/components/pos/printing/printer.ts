"use client";

import { drawerKickBytes, encodeEscPos } from "./escpos";
import { layout, type PrintDoc } from "./receipt";

/**
 * Printer transports, chosen per device (stored in localStorage):
 *  - "usb":     WebUSB, raw ESC/POS to the printer's bulk OUT endpoint (Chrome/Edge).
 *  - "serial":  Web Serial, for USB-serial / Bluetooth-SPP printers (Chrome/Edge).
 *  - "browser": the system print dialog with an 80/58 mm page (any browser). No drawer kick.
 *  - "none":    printing off.
 * Connecting needs a user gesture (Settings → Connect); later prints reuse the permission.
 */
export type PrinterKind = "none" | "browser" | "usb" | "serial";
export interface PrinterConfig {
  kind: PrinterKind;
  width: 32 | 42 | 48; // characters per line: 58 mm ≈ 32, 80 mm ≈ 42–48
  autoPrint: boolean;
  kitchenTicket: boolean;
  kickDrawer: boolean;
  baudRate: number;
}

const KEY = "pos.printer.v1";
export const DEFAULT_PRINTER: PrinterConfig = { kind: "browser", width: 42, autoPrint: false, kitchenTicket: false, kickDrawer: true, baudRate: 9600 };

export function loadPrinterConfig(): PrinterConfig {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULT_PRINTER, ...(JSON.parse(raw) as Partial<PrinterConfig>) } : DEFAULT_PRINTER;
  } catch {
    return DEFAULT_PRINTER;
  }
}
export function savePrinterConfig(c: PrinterConfig) {
  localStorage.setItem(KEY, JSON.stringify(c));
}

// ---- minimal typings for WebUSB / Web Serial (not in lib.dom yet) ----
interface UsbEndpoint {
  endpointNumber: number;
  direction: "in" | "out";
  type: string;
}
interface UsbInterface {
  interfaceNumber: number;
  alternate: { endpoints: UsbEndpoint[] };
}
interface UsbDevice {
  opened: boolean;
  productName?: string;
  configuration: { interfaces: UsbInterface[] } | null;
  open(): Promise<void>;
  selectConfiguration(n: number): Promise<void>;
  claimInterface(n: number): Promise<void>;
  transferOut(ep: number, data: BufferSource): Promise<unknown>;
}
interface Usb {
  getDevices(): Promise<UsbDevice[]>;
  requestDevice(o: { filters: unknown[] }): Promise<UsbDevice>;
}
interface SerialPortLike {
  readable: unknown;
  writable: WritableStream<Uint8Array> | null;
  open(o: { baudRate: number }): Promise<void>;
  getInfo?(): { usbProductId?: number };
}
interface SerialLike {
  getPorts(): Promise<SerialPortLike[]>;
  requestPort(): Promise<SerialPortLike>;
}
const usb = (): Usb | undefined => (navigator as unknown as { usb?: Usb }).usb;
const serial = (): SerialLike | undefined => (navigator as unknown as { serial?: SerialLike }).serial;

export const supports = {
  usb: () => typeof navigator !== "undefined" && !!usb(),
  serial: () => typeof navigator !== "undefined" && !!serial(),
};

export class PrinterError extends Error {}

/** User gesture required. Remembers the device permission in the browser. */
export async function connectPrinter(kind: "usb" | "serial"): Promise<string> {
  if (kind === "usb") {
    const u = usb();
    if (!u) throw new PrinterError("This browser has no WebUSB. Use Chrome or Edge, or choose the browser print dialog.");
    const d = await u.requestDevice({ filters: [] });
    return d.productName ?? "USB printer";
  }
  const s = serial();
  if (!s) throw new PrinterError("This browser has no Web Serial. Use Chrome or Edge, or choose the browser print dialog.");
  await s.requestPort();
  return "Serial printer";
}

let usbOut: { device: UsbDevice; endpoint: number } | null = null;

async function usbWrite(bytes: Uint8Array) {
  const u = usb();
  if (!u) throw new PrinterError("WebUSB not available");
  if (!usbOut || !usbOut.device.opened) {
    const [device] = await u.getDevices();
    if (!device) throw new PrinterError("No USB printer connected. Open Printer settings and tap Connect.");
    if (!device.opened) await device.open();
    if (!device.configuration) await device.selectConfiguration(1);
    const iface = device.configuration!.interfaces.find((i) => i.alternate.endpoints.some((e) => e.direction === "out" && e.type === "bulk"));
    if (!iface) throw new PrinterError("This USB device is not a printer");
    await device.claimInterface(iface.interfaceNumber);
    usbOut = { device, endpoint: iface.alternate.endpoints.find((e) => e.direction === "out" && e.type === "bulk")!.endpointNumber };
  }
  // Send in chunks: some printers have small buffers.
  for (let i = 0; i < bytes.length; i += 4096) await usbOut.device.transferOut(usbOut.endpoint, bytes.slice(i, i + 4096));
}

let serialPort: SerialPortLike | null = null;

async function serialWrite(bytes: Uint8Array, baudRate: number) {
  const s = serial();
  if (!s) throw new PrinterError("Web Serial not available");
  if (!serialPort) {
    const [port] = await s.getPorts();
    if (!port) throw new PrinterError("No serial printer connected. Open Printer settings and tap Connect.");
    if (!port.writable) await port.open({ baudRate });
    serialPort = port;
  }
  const writer = serialPort.writable!.getWriter();
  try {
    await writer.write(bytes);
  } finally {
    writer.releaseLock();
  }
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

/** Browser fallback: the same fixed-width layout in a hidden iframe, then print(). */
export function docToHtml(doc: PrintDoc, width: number): string {
  const mm = width <= 32 ? 58 : 80;
  const body = layout(doc, width)
    .map((l) => {
      const text = escapeHtml(l.text) || "&nbsp;";
      return l.big ? `<div class="b big">${text}</div>` : `<div class="${l.bold ? "b" : ""}">${text}</div>`;
    })
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Receipt</title><style>
@page{size:${mm}mm auto;margin:2mm}
body{margin:0;font:12px/1.35 ui-monospace,Menlo,Consolas,monospace;color:#000;width:${mm - 4}mm}
div{white-space:pre;overflow:hidden}.b{font-weight:700}.big{font-size:20px;line-height:1.2;letter-spacing:.02em}
</style></head><body>${body}</body></html>`;
}

function browserPrint(doc: PrintDoc, width: number): Promise<void> {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    document.body.appendChild(frame);
    const w = frame.contentWindow!;
    w.document.open();
    w.document.write(docToHtml(doc, width));
    w.document.close();
    const done = () => {
      setTimeout(() => frame.remove(), 500);
      resolve();
    };
    w.addEventListener("afterprint", done, { once: true });
    setTimeout(() => {
      w.focus();
      w.print();
      // Some browsers never fire afterprint for iframes.
      setTimeout(done, 60_000);
    }, 50);
  });
}

/** Print a document with the configured transport. Throws PrinterError with a readable message. */
export async function printDoc(doc: PrintDoc, cfg: PrinterConfig = loadPrinterConfig()): Promise<void> {
  try {
    if (cfg.kind === "none") return;
    if (cfg.kind === "browser") return await browserPrint(doc, cfg.width);
    const bytes = encodeEscPos({ ...doc, kick: doc.kick && cfg.kickDrawer }, cfg.width);
    if (cfg.kind === "usb") await usbWrite(bytes);
    else await serialWrite(bytes, cfg.baudRate);
  } catch (e) {
    usbOut = null;
    serialPort = null;
    throw e instanceof PrinterError ? e : new PrinterError(`Printer error: ${(e as Error).message}`);
  }
}

/** Open the cash drawer (ESC/POS printers only; drawers plug into the printer). */
export async function kickDrawer(cfg: PrinterConfig = loadPrinterConfig()): Promise<boolean> {
  if (!cfg.kickDrawer || (cfg.kind !== "usb" && cfg.kind !== "serial")) return false;
  try {
    if (cfg.kind === "usb") await usbWrite(drawerKickBytes());
    else await serialWrite(drawerKickBytes(), cfg.baudRate);
    return true;
  } catch (e) {
    usbOut = null;
    serialPort = null;
    throw e instanceof PrinterError ? e : new PrinterError(`Drawer error: ${(e as Error).message}`);
  }
}
