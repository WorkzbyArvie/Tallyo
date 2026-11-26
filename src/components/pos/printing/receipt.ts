/**
 * Printable documents as a small, printer-agnostic model. The same model is rendered to
 * ESC/POS bytes (thermal printers) and to HTML (browser print fallback), so a receipt
 * looks the same either way. All amounts arrive as decimal strings from the server; this
 * file only formats them, it never does money arithmetic.
 */

export type Row =
  | { t: "text"; text: string; align?: "left" | "center"; bold?: boolean; big?: boolean }
  | { t: "pair"; left: string; right: string; bold?: boolean; big?: boolean }
  | { t: "rule" }
  | { t: "feed" };

export interface PrintDoc {
  rows: Row[];
  /** Open the cash drawer after printing. */
  kick?: boolean;
}

export interface ReceiptOrder {
  id: string;
  orderNumber: string;
  orderType?: string;
  status: string;
  receiptNumber: string | null;
  grossAmount: string;
  discountTotal: string;
  scPwdDiscountTotal: string;
  vatExemptionTotal: string;
  vatableSales: string;
  vatAmount: string;
  vatExemptSales: string;
  zeroRatedSales: string;
  totalAmount: string;
  amountRefunded?: string;
  vatRate?: string;
  priceMode?: string;
  completedAt?: string | null;
  createdAt?: string;
  note?: string | null;
  lines: {
    productName: string;
    quantity: string;
    unitPrice?: string;
    modifiersUnitTotal?: string;
    grossAmount?: string;
    lineTotal: string;
    taxType?: string;
    note?: string | null;
    modifiers: { name: string }[];
  }[];
  discounts?: { scope: string; beneficiaryName: string | null; beneficiaryIdNo: string | null }[];
  payments: { method: string; status: string; amountApplied: string; amountTendered: string; changeGiven: string; referenceNumber: string | null; providerMethod?: string | null; manualChannel?: string | null }[];
}

export interface ReceiptContext {
  tenant: { name: string; tin: string | null; vatRegistered: boolean };
  branch: { name: string; address: string | null };
  terminal: { name: string; code: string };
  settings: { receiptHeader: string | null; receiptFooter: string | null; vatRate: string };
  cashier: string;
}

const peso = (v: string | null | undefined) => {
  const n = Number(v ?? 0);
  return (Number.isFinite(n) ? n : 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
const qtyStr = (q: string) => String(Number(q));
const nonZero = (v: string | null | undefined) => Number(v ?? 0) !== 0;
const when = (iso?: string | null) =>
  new Date(iso ?? Date.now()).toLocaleString("en-PH", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

const METHOD: Record<string, string> = { CASH: "Cash", GATEWAY: "QR Ph", MANUAL_DIGITAL: "E-wallet/Bank" };
const SETTLED = ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"];

export function buildReceipt(order: ReceiptOrder, ctx: ReceiptContext, opts: { reprint?: boolean; offlineRef?: string | null; kick?: boolean } = {}): PrintDoc {
  const r: Row[] = [];
  const vatPct = `${Number((Number(order.vatRate ?? ctx.settings.vatRate) * 100).toFixed(2))}%`;

  if (opts.reprint) r.push({ t: "text", text: "*** REPRINT ***", align: "center", bold: true });
  r.push({ t: "text", text: ctx.tenant.name, align: "center", bold: true, big: true });
  for (const l of (ctx.settings.receiptHeader ?? "").split(/\r?\n/).filter(Boolean)) r.push({ t: "text", text: l, align: "center" });
  r.push({ t: "text", text: ctx.branch.name, align: "center" });
  if (ctx.branch.address) r.push({ t: "text", text: ctx.branch.address, align: "center" });
  if (ctx.tenant.tin) r.push({ t: "text", text: `${ctx.tenant.vatRegistered ? "VAT REG" : "NON-VAT REG"} TIN: ${ctx.tenant.tin}`, align: "center" });
  r.push({ t: "rule" });

  if (opts.offlineRef) {
    r.push({ t: "text", text: "OFFLINE SALE", align: "center", bold: true });
    r.push({ t: "text", text: `Ref ${opts.offlineRef}`, align: "center" });
    r.push({ t: "text", text: "Receipt number is assigned when the register reconnects.", align: "center" });
  } else {
    r.push({ t: "pair", left: "Receipt no.", right: order.receiptNumber ? order.receiptNumber.padStart(8, "0") : "-", bold: true });
  }
  r.push({ t: "pair", left: "Order", right: order.orderNumber });
  r.push({ t: "pair", left: "Date", right: when(order.completedAt ?? order.createdAt) });
  r.push({ t: "pair", left: "Register", right: `${ctx.terminal.code} ${ctx.terminal.name}` });
  r.push({ t: "pair", left: "Cashier", right: ctx.cashier });
  r.push({ t: "rule" });

  for (const l of order.lines) {
    const tag = l.taxType === "VAT_EXEMPT" ? " (E)" : l.taxType === "ZERO_RATED" ? " (Z)" : "";
    r.push({ t: "pair", left: `${qtyStr(l.quantity)} x ${l.productName}${tag}`, right: peso(l.grossAmount ?? l.lineTotal) });
    for (const m of l.modifiers) r.push({ t: "text", text: `   + ${m.name}` });
    if (l.note) r.push({ t: "text", text: `   "${l.note}"` });
  }
  r.push({ t: "rule" });

  r.push({ t: "pair", left: "Subtotal", right: peso(order.grossAmount) });
  if (nonZero(order.discountTotal)) r.push({ t: "pair", left: "Less: discount", right: `-${peso(order.discountTotal)}` });
  if (nonZero(order.vatExemptionTotal)) r.push({ t: "pair", left: "Less: VAT exemption", right: `-${peso(order.vatExemptionTotal)}` });
  if (nonZero(order.scPwdDiscountTotal)) r.push({ t: "pair", left: "Less: SC/PWD 20%", right: `-${peso(order.scPwdDiscountTotal)}` });
  if (order.priceMode === "VAT_EXCLUSIVE" && nonZero(order.vatAmount)) r.push({ t: "pair", left: `Add: VAT (${vatPct})`, right: peso(order.vatAmount) });
  r.push({ t: "pair", left: "TOTAL", right: `P${peso(order.totalAmount)}`, bold: true, big: true });

  const paid = order.payments.filter((p) => SETTLED.includes(p.status));
  for (const p of paid) {
    const label = p.method === "MANUAL_DIGITAL" && p.manualChannel ? p.manualChannel.replace("_", " ") : (METHOD[p.method] ?? p.method);
    if (p.method === "CASH") {
      r.push({ t: "pair", left: "Cash", right: peso(p.amountTendered) });
      if (nonZero(p.changeGiven)) r.push({ t: "pair", left: "Change", right: peso(p.changeGiven), bold: true });
    } else {
      r.push({ t: "pair", left: label, right: peso(p.amountApplied) });
      if (p.referenceNumber) r.push({ t: "text", text: `   Ref ${p.referenceNumber}` });
    }
  }
  if (nonZero(order.amountRefunded)) r.push({ t: "pair", left: "Refunded", right: `-${peso(order.amountRefunded)}` });
  r.push({ t: "rule" });

  if (ctx.tenant.vatRegistered) {
    r.push({ t: "pair", left: "VATable sales", right: peso(order.vatableSales) });
    r.push({ t: "pair", left: `VAT (${vatPct})`, right: peso(order.vatAmount) });
    r.push({ t: "pair", left: "VAT-exempt sales", right: peso(order.vatExemptSales) });
    r.push({ t: "pair", left: "Zero-rated sales", right: peso(order.zeroRatedSales) });
    r.push({ t: "rule" });
  }

  const beneficiaries = (order.discounts ?? []).filter((d) => d.scope === "SENIOR_CITIZEN" || d.scope === "PWD");
  for (const b of beneficiaries) {
    r.push({ t: "text", text: `${b.scope === "PWD" ? "PWD" : "Senior Citizen"}: ${b.beneficiaryName ?? ""}` });
    r.push({ t: "text", text: `ID no.: ${b.beneficiaryIdNo ?? ""}` });
    r.push({ t: "text", text: "Signature: ____________________" });
  }
  r.push({ t: "text", text: "Sold to: ______________________" });
  r.push({ t: "text", text: "TIN: __________________________" });
  r.push({ t: "text", text: "Address: ______________________" });
  r.push({ t: "feed" });

  for (const l of (ctx.settings.receiptFooter ?? "").split(/\r?\n/).filter(Boolean)) r.push({ t: "text", text: l, align: "center" });
  // Not a BIR-accredited CAS/POS yet: the receipt must not pass as an official receipt.
  r.push({ t: "text", text: "THIS DOCUMENT IS NOT VALID", align: "center", bold: true });
  r.push({ t: "text", text: "FOR CLAIM OF INPUT TAX", align: "center", bold: true });
  if (order.status === "VOIDED") r.push({ t: "text", text: "*** VOIDED ***", align: "center", bold: true, big: true });

  return { rows: r, kick: opts.kick ?? false };
}

/** Kitchen / bar ticket: big order number, items and notes, no prices. */
export function buildKitchenTicket(order: ReceiptOrder, ctx: { terminal: { code: string }; cashier: string }, opts: { offlineRef?: string | null } = {}): PrintDoc {
  const r: Row[] = [
    { t: "text", text: "KITCHEN", align: "center", bold: true },
    { t: "text", text: opts.offlineRef ?? order.orderNumber, align: "center", bold: true, big: true },
    { t: "pair", left: (order.orderType ?? "").replace("_", " "), right: when(order.createdAt) },
    { t: "pair", left: `Register ${ctx.terminal.code}`, right: ctx.cashier },
    { t: "rule" },
  ];
  for (const l of order.lines) {
    r.push({ t: "text", text: `${qtyStr(l.quantity)} x ${l.productName}`, bold: true, big: true });
    for (const m of l.modifiers) r.push({ t: "text", text: `   + ${m.name}`, bold: true });
    if (l.note) r.push({ t: "text", text: `   NOTE: ${l.note}`, bold: true });
  }
  if (order.note) r.push({ t: "rule" }, { t: "text", text: order.note, bold: true });
  return { rows: r };
}

/** Plain text test page: checks width, alignment and the drawer. */
export function buildTestPage(width: number): PrintDoc {
  return {
    rows: [
      { t: "text", text: "Printer test", align: "center", bold: true, big: true },
      { t: "text", text: "1234567890".repeat(Math.ceil(width / 10)).slice(0, width) },
      { t: "pair", left: "Left", right: "Right" },
      { t: "rule" },
      { t: "text", text: "If this fits on one line per row, the paper width is right.", align: "center" },
    ],
  };
}

// ---------------------------------------------------------------------------
// Layout to fixed-width lines (shared by ESC/POS and HTML)
// ---------------------------------------------------------------------------

export interface Line {
  text: string;
  bold: boolean;
  big: boolean;
}

/** Thermal fonts are ASCII/CP437: fold accents and the peso sign. */
export function toAscii(s: string): string {
  return s
    .replace(/₱/g, "P")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7e]/g, "?");
}

function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (!word) continue;
    if (word.length > width) {
      if (line) out.push(line);
      for (let i = 0; i < word.length; i += width) out.push(word.slice(i, i + width));
      line = "";
      continue;
    }
    if (!line) line = word;
    else if (line.length + 1 + word.length <= width) line += ` ${word}`;
    else {
      out.push(line);
      line = word;
    }
  }
  if (line || !out.length) out.push(line);
  return out;
}

export function layout(doc: PrintDoc, width: number): Line[] {
  const lines: Line[] = [];
  for (const row of doc.rows) {
    if (row.t === "rule") lines.push({ text: "-".repeat(width), bold: false, big: false });
    else if (row.t === "feed") lines.push({ text: "", bold: false, big: false });
    else if (row.t === "text") {
      const w = row.big ? Math.floor(width / 2) : width;
      for (const part of wrap(toAscii(row.text), w)) {
        const pad = row.align === "center" ? Math.max(0, Math.floor((w - part.length) / 2)) : 0;
        lines.push({ text: " ".repeat(pad) + part, bold: !!row.bold, big: !!row.big });
      }
    } else {
      const w = row.big ? Math.floor(width / 2) : width;
      const right = toAscii(row.right);
      const leftParts = wrap(toAscii(row.left), Math.max(4, w - right.length - 1));
      leftParts.forEach((part, i) => {
        const last = i === leftParts.length - 1;
        lines.push({ text: last ? part + " ".repeat(Math.max(1, w - part.length - right.length)) + right : part, bold: !!row.bold, big: !!row.big });
      });
    }
  }
  return lines;
}
