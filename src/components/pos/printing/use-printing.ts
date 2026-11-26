"use client";

import { useCallback } from "react";
import { useToast } from "../toast";
import type { Bootstrap } from "../types";
import { kickDrawer, loadPrinterConfig, printDoc, PrinterError } from "./printer";
import { buildKitchenTicket, buildReceipt, type ReceiptOrder } from "./receipt";

/** Receipt / kitchen ticket / drawer actions for the register. Failures toast, never throw. */
export function usePrinting(boot: Bootstrap, cashier: string) {
  const toast = useToast();

  const report = useCallback((e: unknown) => toast("error", e instanceof PrinterError ? e.message : "Could not print"), [toast]);

  const printReceipt = useCallback(
    async (order: ReceiptOrder, opts: { reprint?: boolean; offlineRef?: string | null; auto?: boolean } = {}) => {
      const cfg = loadPrinterConfig();
      if (cfg.kind === "none" || (opts.auto && !cfg.autoPrint)) return;
      const ctx = { tenant: boot.tenant, branch: boot.branch, terminal: boot.terminal, settings: boot.settings, cashier };
      const hasCash = order.payments.some((p) => p.method === "CASH" && Number(p.amountTendered) > 0);
      try {
        await printDoc(buildReceipt(order, ctx, { reprint: opts.reprint ?? false, offlineRef: opts.offlineRef ?? null, kick: !opts.reprint && hasCash }), cfg);
        if (!opts.reprint && cfg.kitchenTicket && boot.modules.includes("KITCHEN_DISPLAY")) {
          await printDoc(buildKitchenTicket(order, { terminal: boot.terminal, cashier }, { offlineRef: opts.offlineRef ?? null }), cfg);
        }
      } catch (e) {
        report(e);
      }
    },
    [boot, cashier, report],
  );

  /** Drawer kick after a cash sale when printing is off for the sale, or for No sale. */
  const openDrawer = useCallback(async () => {
    try {
      return await kickDrawer();
    } catch (e) {
      report(e);
      return false;
    }
  }, [report]);

  return { printReceipt, openDrawer };
}
