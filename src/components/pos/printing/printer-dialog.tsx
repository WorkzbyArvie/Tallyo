"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { connectPrinter, DEFAULT_PRINTER, kickDrawer, loadPrinterConfig, printDoc, PrinterError, savePrinterConfig, supports, type PrinterConfig, type PrinterKind } from "./printer";
import { buildTestPage } from "./receipt";

const KINDS: { id: PrinterKind; label: string; help: string }[] = [
  { id: "usb", label: "USB thermal", help: "ESC/POS printer on USB (Chrome/Edge). Fast, silent, opens the drawer." },
  { id: "serial", label: "Serial / Bluetooth", help: "USB-serial or paired Bluetooth printer (Chrome/Edge)." },
  { id: "browser", label: "Print dialog", help: "Any printer through the system dialog. Cannot open the drawer." },
  { id: "none", label: "Off", help: "No receipts are printed." },
];

/** Per-device printer settings (stored on this device only). */
export function PrinterDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [cfg, setCfg] = useState<PrinterConfig>(DEFAULT_PRINTER);
  const [status, setStatus] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setCfg(loadPrinterConfig());
      setStatus(null);
    }
  }, [open]);

  const update = (patch: Partial<PrinterConfig>) => {
    const next = { ...cfg, ...patch };
    setCfg(next);
    savePrinterConfig(next);
  };

  const attempt = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    setStatus(null);
    try {
      const res = await fn();
      setStatus({ tone: "ok", text: typeof res === "string" ? res : label });
    } catch (e) {
      setStatus({ tone: "err", text: e instanceof PrinterError ? e.message : (e as Error).name === "NotFoundError" ? "No printer was chosen." : `Failed: ${(e as Error).message}` });
    } finally {
      setBusy(false);
    }
  };

  const unsupported = (cfg.kind === "usb" && !supports.usb()) || (cfg.kind === "serial" && !supports.serial());

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Printer" description="Settings are saved on this device only.">
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Printer type">
            {KINDS.map((k) => (
              <button
                key={k.id}
                type="button"
                role="radio"
                aria-checked={cfg.kind === k.id}
                onClick={() => update({ kind: k.id })}
                className={cn("min-h-14 cursor-pointer rounded-lg border-2 px-3 py-2 text-left", cfg.kind === k.id ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted")}
              >
                <span className="block font-semibold">{k.label}</span>
              </button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">{KINDS.find((k) => k.id === cfg.kind)!.help}</p>
          {unsupported ? <p className="rounded-lg bg-warning-surface p-3 text-sm font-semibold text-warning">This browser can&apos;t talk to the printer directly. Use Chrome or Edge, or pick Print dialog.</p> : null}

          {cfg.kind !== "none" ? (
            <>
              <div>
                <p className="mb-1.5 text-sm font-semibold">Paper width</p>
                <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Paper width">
                  {([32, 42, 48] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      role="radio"
                      aria-checked={cfg.width === w}
                      onClick={() => update({ width: w })}
                      className={cn("h-12 cursor-pointer rounded-lg border-2 text-sm font-semibold", cfg.width === w ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted")}
                    >
                      {w === 32 ? "58 mm" : w === 42 ? "80 mm" : "80 mm wide font"}
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex min-h-11 cursor-pointer items-center gap-3">
                <input type="checkbox" className="size-5" checked={cfg.autoPrint} onChange={(e) => update({ autoPrint: e.target.checked })} />
                Print the receipt automatically after each sale
              </label>
              <label className="flex min-h-11 cursor-pointer items-center gap-3">
                <input type="checkbox" className="size-5" checked={cfg.kitchenTicket} onChange={(e) => update({ kitchenTicket: e.target.checked })} />
                Also print a kitchen ticket (when the Kitchen module is on)
              </label>
              {cfg.kind === "usb" || cfg.kind === "serial" ? (
                <label className="flex min-h-11 cursor-pointer items-center gap-3">
                  <input type="checkbox" className="size-5" checked={cfg.kickDrawer} onChange={(e) => update({ kickDrawer: e.target.checked })} />
                  Open the cash drawer on cash sales and No sale
                </label>
              ) : null}
              {cfg.kind === "serial" ? (
                <label className="flex flex-col gap-1.5 text-sm font-semibold">
                  Baud rate
                  <select value={cfg.baudRate} onChange={(e) => update({ baudRate: Number(e.target.value) })} className="h-12 rounded-lg border-2 border-input bg-card px-3 text-base">
                    {[9600, 19200, 38400, 115200].map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}

              <div className="flex flex-wrap gap-2">
                {cfg.kind === "usb" || cfg.kind === "serial" ? (
                  <Button variant="primary" disabled={busy || unsupported} onClick={() => attempt("Connected", () => connectPrinter(cfg.kind as "usb" | "serial").then((n) => `Connected: ${n}`))}>
                    Connect printer
                  </Button>
                ) : null}
                <Button disabled={busy || unsupported} onClick={() => attempt("Test page sent", () => printDoc(buildTestPage(cfg.width), cfg))}>
                  Test print
                </Button>
                {cfg.kind === "usb" || cfg.kind === "serial" ? (
                  <Button disabled={busy || unsupported} onClick={() => attempt("Drawer opened", () => kickDrawer({ ...cfg, kickDrawer: true }))}>
                    Test drawer
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}

          {status ? (
            <p role={status.tone === "err" ? "alert" : "status"} className={cn("font-semibold", status.tone === "err" ? "text-destructive" : "text-charge")}>
              {status.text}
            </p>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
