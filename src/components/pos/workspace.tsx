"use client";

import { ArrowDownUp, ClipboardList, CloudUpload, DoorOpen, FileBarChart, FileCheck2, History, Lock, LogOut, PackageOpen, Printer, Wifi, WifiOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Dec } from "@/domain/money/decimal";
import { cn, formatPeso } from "@/lib/utils";
import { api, ApiError } from "./api";
import { Catalog } from "./catalog";
import { LineDialog, OrderDiscountDialog, ScPwdDialog } from "./cart-dialogs";
import { CartPanel } from "./cart-panel";
import { cartReducer, emptyCart, previewTotals, toCartPayload, type CartLine, type CartState } from "./cart-store";
import { useBarcodeWedge } from "./hooks";
import { ModifierDialog } from "./modifier-dialog";
import { OfflineChargeDialog, offlineBlocker, SyncDialog, useOutbox } from "./offline/offline-dialogs";
import { OpenOrdersDialog } from "./open-orders-dialog";
import { OrderHistoryDialog } from "./order-history-dialog";
import { useOverride } from "./override";
import { PaymentDialog } from "./payment-dialog";
import { loadPrinterConfig } from "./printing/printer";
import { PrinterDialog } from "./printing/printer-dialog";
import type { ReceiptOrder } from "./printing/receipt";
import { usePrinting } from "./printing/use-printing";
import { CashMovementDialog, CloseShiftDialog, OpenShiftDialog } from "./shift-dialogs";
import { useToast } from "./toast";
import type { Bootstrap, OrderDto, OrderType, Product, SessionStaff } from "./types";

interface OrderDetail extends Omit<OrderDto, "lines"> {
  orderType: OrderType;
  guestCount: number;
  lines: {
    id: string;
    productName: string;
    quantity: string;
    lineTotal: string;
    productId: string | null;
    unitPrice: string;
    originalUnitPrice: string;
    priceOverrideReason: string | null;
    note: string | null;
    modifiers: { modifierId: string | null; name: string; priceDelta: string }[];
  }[];
  discounts: { lineId: string | null; scope: string; kind: "PERCENT" | "AMOUNT"; value: string; reason: string | null; beneficiaryName: string | null; beneficiaryIdNo: string | null }[];
}

/** Rebuild a local cart from a saved OPEN/PARKED order (resume). */
function cartFromOrder(o: OrderDetail, products: Product[]): CartState | null {
  const byId = new Map(products.map((p) => [p.id, p]));
  const lines: CartLine[] = [];
  for (const l of o.lines) {
    const product = l.productId ? byId.get(l.productId) : undefined;
    if (!product) return null; // product removed from catalog since: cannot safely edit
    const d = o.discounts.find((x) => x.lineId === l.id && x.scope === "LINE");
    lines.push({
      key: crypto.randomUUID(),
      product,
      quantity: Number(l.quantity),
      modifiers: l.modifiers.filter((m) => m.modifierId).map((m) => ({ id: m.modifierId!, name: m.name, priceDelta: m.priceDelta })),
      lineDiscount: d ? { kind: d.kind, value: d.value } : null,
      priceOverride: l.priceOverrideReason ? { unitPrice: l.unitPrice, reason: l.priceOverrideReason } : null,
      note: l.note,
    });
  }
  const od = o.discounts.find((x) => x.scope === "ORDER");
  return {
    lines,
    orderType: o.orderType,
    orderDiscount: od ? { kind: od.kind, value: od.value, reason: od.reason ?? "" } : null,
    beneficiaries: o.discounts
      .filter((x) => x.scope === "SENIOR_CITIZEN" || x.scope === "PWD")
      .map((x) => ({ type: x.scope as "SENIOR_CITIZEN" | "PWD", name: x.beneficiaryName ?? "", idNo: x.beneficiaryIdNo ?? "" })),
    guestCount: o.guestCount,
    orderId: o.id,
    version: o.version,
    createKey: crypto.randomUUID(),
  };
}

export function Workspace({
  boot,
  staff,
  online,
  onLock,
  onRefresh,
}: {
  boot: Bootstrap;
  staff: SessionStaff;
  online: boolean;
  onLock: (reason: "manual" | "idle") => void;
  onRefresh: () => Promise<void>;
}) {
  const toast = useToast();
  const run = useOverride();
  const defaultType = boot.settings.posLayout.defaultOrderType ?? "TAKEOUT";
  const [cart, dispatch] = useReducer(cartReducer, defaultType, emptyCart);
  const [mode, setMode] = useState<"grid" | "scan">(boot.modules.includes("BARCODE_SCAN") && boot.settings.posLayout.defaultMode === "scan" ? "scan" : "grid");
  const [modProduct, setModProduct] = useState<Product | null>(null);
  const [editKey, setEditKey] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "discount" | "scpwd" | "openShift" | "closeShift" | "cash" | "orders" | "xreading" | "zreading" | "history" | "printer" | "sync" | "offlineCharge">(null);
  const [payOrder, setPayOrder] = useState<OrderDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [xReading, setXReading] = useState<Record<string, unknown> | null>(null);
  const [zReading, setZReading] = useState<Record<string, unknown> | null>(null);
  const { printReceipt, openDrawer } = usePrinting(boot, staff.displayName);
  const outbox = useOutbox();

  const totals = useMemo(() => previewTotals(cart, boot.settings), [cart, boot.settings]);
  const shiftsOn = boot.modules.includes("SHIFT_MANAGEMENT");
  const can = (p: string) => staff.permissions.includes(p);
  const vatPct = `${new Dec(boot.settings.vatRate).times(100).toString()}%`;
  const vatLabel = boot.tenant.vatRegistered ? (boot.settings.priceMode === "VAT_INCLUSIVE" ? `VAT (${vatPct}) included` : `VAT (${vatPct})`) : "Non-VAT";

  const chargeBlockedReason = !online ? offlineBlocker(cart, boot, staff) : shiftsOn && !boot.shift ? "Open a shift before charging." : null;

  // Completed sale: print (if auto-print is on) and open the drawer for cash, once per order.
  const handled = useRef(new Set<string>());
  useEffect(() => {
    if (!payOrder || payOrder.status !== "COMPLETED" || handled.current.has(payOrder.id)) return;
    handled.current.add(payOrder.id);
    const o = payOrder as unknown as ReceiptOrder;
    void (async () => {
      await printReceipt(o, { auto: true });
      // Auto-print already kicks the drawer for cash; otherwise kick it on its own.
      if (!loadPrinterConfig().autoPrint && o.payments.some((p) => p.method === "CASH")) await openDrawer();
    })();
  }, [payOrder, printReceipt, openDrawer]);

  const pick = useCallback(
    (p: Product) => {
      if (p.modifierGroups.length && boot.modules.includes("MODIFIERS")) setModProduct(p);
      else dispatch({ type: "add", product: p });
    },
    [boot.modules],
  );

  const scan = useCallback(
    (code: string): boolean => {
      const c = code.trim();
      const p = boot.products.find((x) => x.barcode === c) ?? boot.products.find((x) => x.sku.toLowerCase() === c.toLowerCase());
      if (!p) {
        toast("error", `No product with code ${c}`);
        return false;
      }
      pick(p);
      return true;
    },
    [boot.products, pick, toast],
  );
  useBarcodeWedge(boot.modules.includes("BARCODE_SCAN") && !modProduct && !payOrder && dialog === null && editKey === null, scan);

  /** Create or update the server order for the current cart (manager PIN if needed). */
  const save = async (park: boolean): Promise<OrderDto | null> => {
    const payload = toCartPayload(cart);
    let dto: OrderDto | null;
    if (cart.orderId) {
      dto = await run("This order", (override) => api<OrderDto>(`/api/pos/orders/${cart.orderId}`, { method: "PUT", body: { expectedVersion: cart.version, cart: payload, override } }));
      if (dto && park) dto = await api<OrderDto>(`/api/pos/orders/${cart.orderId}/park`, { body: { parked: true } });
    } else {
      dto = await run("This order", (override) =>
        api<OrderDto>("/api/pos/orders", { body: { idempotencyKey: cart.createKey, cart: payload, park, override, clientCreatedAt: new Date().toISOString() } }),
      );
    }
    if (dto) dispatch({ type: "saved", orderId: dto.id, version: dto.version });
    return dto;
  };

  const withBusy = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast("error", e instanceof ApiError ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  const charge = () => {
    if (!online) {
      if (totals) setDialog("offlineCharge");
      return;
    }
    void withBusy(async () => {
      const dto = await save(false);
      if (dto) setPayOrder(dto);
    });
  };

  const park = () =>
    withBusy(async () => {
      const dto = await save(true);
      if (dto) {
        toast("success", `Order ${dto.orderNumber} parked`);
        dispatch({ type: "clear", orderType: defaultType });
      }
    });

  const resume = (orderId: string) =>
    withBusy(async () => {
      const o = await api<OrderDetail>(`/api/pos/orders/${orderId}`);
      setDialog(null);
      if (o.status === "PARTIALLY_PAID") {
        setPayOrder(o);
        return;
      }
      const restored = cartFromOrder(o, boot.products);
      if (!restored) throw new ApiError("CONFLICT", "An item on this order is no longer sold. Void it and ring it up again.", 409);
      dispatch({ type: "load", state: restored });
    });

  const finishPayment = () => {
    setPayOrder(null);
    dispatch({ type: "clear", orderType: defaultType });
  };
  const closePayment = () => {
    if (payOrder && payOrder.status === "PARTIALLY_PAID") {
      toast("success", `Order ${payOrder.orderNumber} saved as partly paid`);
      dispatch({ type: "clear", orderType: defaultType });
    }
    setPayOrder(null);
  };

  const noSale = () =>
    withBusy(async () => {
      const res = await run("Opening the drawer (no sale)", (override) =>
        api("/api/pos/shift?action=cash", { body: { idempotencyKey: crypto.randomUUID(), type: "NO_SALE_OPEN", amount: "0", reasonCode: "NO_SALE", override } }),
      );
      if (res) {
        const kicked = await openDrawer();
        toast("success", kicked ? "No-sale recorded, drawer opened" : "No-sale recorded");
      }
    });

  const xRead = () =>
    withBusy(async () => {
      const res = await run("X reading", () => api<Record<string, unknown>>("/api/pos/shift?action=x-reading", { body: {} }));
      if (res) {
        setXReading(res);
        setDialog("xreading");
      }
    });

  const zRead = () =>
    withBusy(async () => {
      const res = await run("Z reading (end of day)", () => api<Record<string, unknown>>("/api/pos/shift?action=z-reading", { body: {} }));
      if (res) {
        setZReading(res);
        setDialog("zreading");
      }
    });

  const editing = cart.lines.find((l) => l.key === editKey) ?? null;

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b border-border bg-card px-4 py-2">
        <div className="mr-auto min-w-0">
          <p className="truncate font-heading text-lg font-semibold">{boot.tenant.name}</p>
          <p className="truncate text-sm text-muted-foreground">
            {boot.terminal.name} · {staff.displayName}
          </p>
        </div>
        <span className={cn("inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-semibold", online ? "bg-muted" : "bg-warning-surface text-warning")}>
          {online ? <Wifi className="size-4" aria-hidden /> : <WifiOff className="size-4" aria-hidden />}
          {online ? "Online" : "Offline"}
        </span>
        {shiftsOn ? (
          boot.shift ? (
            <span className="inline-flex h-9 items-center rounded-full bg-muted px-3 text-sm font-semibold">
              Shift since {new Date(boot.shift.openedAt).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" })}
            </span>
          ) : (
            <Button variant="charge" size="sm" onClick={() => setDialog("openShift")} disabled={!can("shift.open")}>
              <DoorOpen aria-hidden /> Open shift
            </Button>
          )
        ) : null}
        {outbox.items.length ? (
          <Button size="sm" variant={outbox.problems ? "destructive" : "outline"} onClick={() => setDialog("sync")}>
            <CloudUpload aria-hidden /> {outbox.pending ? `${outbox.pending} to send` : `${outbox.problems} to review`}
          </Button>
        ) : null}
        <Button size="sm" onClick={() => setDialog("orders")} disabled={!online}>
          <ClipboardList aria-hidden /> Open orders
        </Button>
        <Button size="sm" onClick={() => setDialog("history")} disabled={!online}>
          <History aria-hidden /> History
        </Button>
        {shiftsOn && boot.shift ? (
          <>
            <Button size="sm" onClick={() => setDialog("cash")}>
              <ArrowDownUp aria-hidden /> Cash in/out
            </Button>
            <Button size="sm" onClick={noSale} disabled={busy}>
              <PackageOpen aria-hidden /> No sale
            </Button>
            <Button size="sm" onClick={xRead} disabled={busy}>
              <FileBarChart aria-hidden /> X reading
            </Button>
            <Button size="sm" onClick={() => (outbox.pending ? toast("error", "Send the offline sales before closing the shift") : setDialog("closeShift"))} disabled={!online}>
              <LogOut aria-hidden /> Close shift
            </Button>
          </>
        ) : null}
        {shiftsOn && !boot.shift && online && can("shift.z_reading") ? (
          <Button size="sm" onClick={zRead} disabled={busy}>
            <FileCheck2 aria-hidden /> Z reading
          </Button>
        ) : null}
        <Button size="icon" variant="ghost" onClick={() => setDialog("printer")} aria-label="Printer settings">
          <Printer aria-hidden />
        </Button>
        <Button size="sm" variant="primary" onClick={() => onLock("manual")}>
          <Lock aria-hidden /> Lock
        </Button>
      </header>

      {shiftsOn && !boot.shift ? (
        <p className="border-b border-border bg-warning-surface px-4 py-2 text-sm font-semibold text-warning">No open shift on this register. Open a shift and count the starting cash before selling.</p>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <Catalog products={boot.products} categories={boot.categories} scanEnabled={boot.modules.includes("BARCODE_SCAN")} mode={mode} onModeChange={setMode} onPick={pick} onScan={scan} />
        <CartPanel
          cart={cart}
          totals={totals}
          dispatch={dispatch}
          onEditLine={setEditKey}
          onDiscount={() => setDialog("discount")}
          onScPwd={() => setDialog("scpwd")}
          onPark={park}
          onCharge={charge}
          busy={busy}
          canCharge={chargeBlockedReason === null}
          chargeBlockedReason={chargeBlockedReason}
          vatLabel={vatLabel}
        />
      </div>

      <ModifierDialog
        product={modProduct}
        onClose={() => setModProduct(null)}
        onAdd={(mods) => {
          if (modProduct) dispatch({ type: "add", product: modProduct, modifiers: mods });
          setModProduct(null);
        }}
      />
      <LineDialog
        line={editing}
        canOverridePrice={can("order.price_override")}
        onClose={() => setEditKey(null)}
        onSave={(patch) => {
          if (editing) dispatch({ type: "updateLine", key: editing.key, patch });
          setEditKey(null);
        }}
        onRemove={() => {
          if (editing) dispatch({ type: "remove", key: editing.key });
          setEditKey(null);
        }}
      />
      <OrderDiscountDialog
        open={dialog === "discount"}
        current={cart.orderDiscount}
        onClose={() => setDialog(null)}
        onSave={(d) => {
          dispatch({ type: "orderDiscount", value: d });
          setDialog(null);
        }}
      />
      <ScPwdDialog
        open={dialog === "scpwd"}
        beneficiaries={cart.beneficiaries}
        guestCount={cart.guestCount}
        onClose={() => setDialog(null)}
        onSave={(b, g) => {
          dispatch({ type: "scPwd", beneficiaries: b, guestCount: g });
          setDialog(null);
        }}
      />
      <OpenShiftDialog
        open={dialog === "openShift"}
        onClose={() => setDialog(null)}
        onOpened={async () => {
          setDialog(null);
          await onRefresh();
          toast("success", "Shift opened");
        }}
      />
      <CloseShiftDialog
        open={dialog === "closeShift"}
        shiftId={boot.shift?.id ?? null}
        onClose={() => setDialog(null)}
        onClosed={async () => {
          setDialog(null);
          await onRefresh();
        }}
      />
      <CashMovementDialog open={dialog === "cash"} onClose={() => setDialog(null)} />
      <OpenOrdersDialog open={dialog === "orders"} onClose={() => setDialog(null)} onResume={resume} />
      <OrderHistoryDialog open={dialog === "history"} onClose={() => setDialog(null)} canRefund onReprint={(o) => printReceipt(o, { reprint: true })} onCashRefund={() => void openDrawer()} />
      <PrinterDialog open={dialog === "printer"} onClose={() => setDialog(null)} />
      <SyncDialog open={dialog === "sync"} onClose={() => setDialog(null)} online={online} canResolve={can("refund.create") || can("order.void")} />
      {dialog === "offlineCharge" && totals ? (
        <OfflineChargeDialog
          cart={cart}
          totals={totals}
          staff={staff}
          onPrint={(o, ref) => printReceipt(o, { offlineRef: ref, auto: true })}
          onFinished={() => {
            setDialog(null);
            dispatch({ type: "clear", orderType: defaultType });
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      <Dialog open={dialog === "zreading"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent title={`Z reading #${String(zReading?.zCounter ?? "")}`} description="End of day for this register. Saved and numbered; it cannot be repeated for the same period.">
          {zReading ? (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2">
              {(
                [
                  ["Transactions", String(zReading.transactionCount)],
                  ["Gross sales", formatPeso(zReading.grossSales as string)],
                  ["Net sales", formatPeso(zReading.netSales as string)],
                  ["VAT", formatPeso(zReading.vatAmount as string)],
                  ["Voids", formatPeso(zReading.voidTotal as string)],
                  ["Refunds", formatPeso(zReading.refundTotal as string)],
                  ["Grand total (start)", formatPeso(zReading.beginningGrandTotal as string)],
                  ["Grand total (end)", formatPeso(zReading.endingGrandTotal as string)],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="text-right font-semibold tabular">{v}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog open={dialog === "xreading"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent title="X reading" description="Mid-shift summary. Does not reset anything.">
          {xReading ? (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2">
              {(
                [
                  ["Transactions", String(xReading.transactionCount)],
                  ["Gross sales", formatPeso(xReading.grossSales as string)],
                  ["Discounts", formatPeso(xReading.discountTotal as string)],
                  ["SC/PWD discounts", formatPeso(xReading.scPwdDiscountTotal as string)],
                  ["Voids", formatPeso(xReading.voidTotal as string)],
                  ["Refunds", formatPeso(xReading.refundTotal as string)],
                  ["Net sales", formatPeso(xReading.netSales as string)],
                  ["VAT", formatPeso(xReading.vatAmount as string)],
                  ["Cash", formatPeso((xReading.paymentsByMethod as Record<string, string>)?.CASH)],
                  ["QR / online", formatPeso((xReading.paymentsByMethod as Record<string, string>)?.GATEWAY)],
                  ["Bank / e-wallet", formatPeso((xReading.paymentsByMethod as Record<string, string>)?.MANUAL_DIGITAL)],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="text-right font-semibold tabular">{v}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </DialogContent>
      </Dialog>
      {payOrder ? (
        <PaymentDialog
          order={payOrder}
          modules={boot.modules}
          online={online}
          onOrder={(o) => setPayOrder(o)}
          onPrint={() => printReceipt(payOrder as unknown as ReceiptOrder)}
          onFinished={finishPayment}
          onClose={closePayment}
        />
      ) : null}
    </div>
  );
}
