import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card, NoAccess, OrderStatusBadge, PageHeader, Peso, Table, fmtDateTime, td, tdNum } from "@/components/admin/ui";
import { loadPage } from "@/server/admin";
import { AppError } from "@/server/errors";
import { orderDetail } from "@/server/services/backoffice";

const METHOD: Record<string, string> = { CASH: "Cash", GATEWAY: "QR Ph / online", MANUAL_DIGITAL: "Bank / e-wallet" };
const SCOPE: Record<string, string> = { LINE: "Line discount", ORDER: "Order discount", SENIOR_CITIZEN: "Senior Citizen", PWD: "PWD" };

async function load(id: string) {
  try {
    return await loadPage((ctx) => orderDetail(ctx, id));
  } catch (e) {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  }
}

export default async function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const res = await load(id);
  if (res.forbidden) return <NoAccess what="orders" />;
  const o = res.data;

  const totals: [string, string][] = [
    ["Gross", o.grossAmount],
    ["Discounts", o.discountTotal],
    ["SC/PWD discount", o.scPwdDiscountTotal],
    ["VAT exemption (SC/PWD)", o.vatExemptionTotal],
    ["VATable sales", o.vatableSales],
    ["VAT", o.vatAmount],
    ["VAT-exempt sales", o.vatExemptSales],
    ["Zero-rated sales", o.zeroRatedSales],
  ];

  return (
    <>
      <Link href="/admin/orders" className="mb-4 inline-flex h-11 items-center gap-2 rounded-lg pr-3 font-semibold hover:underline">
        <ArrowLeft className="size-5" aria-hidden /> Orders
      </Link>
      <PageHeader
        title={`Order ${o.orderNumber}`}
        description={
          <>
            {o.receiptNumber ? `Receipt no. ${o.receiptNumber} · ` : ""}
            {o.terminal.name} · {o.branch.name} · rung up by {o.createdBy.displayName} on {fmtDateTime(o.createdAt)}
            {o.clientCreatedAt ? ` · offline sale made ${fmtDateTime(o.clientCreatedAt)}` : ""}
          </>
        }
        actions={<OrderStatusBadge status={o.status} />}
      />

      {o.status === "VOIDED" ? (
        <p className="mb-6 rounded-lg bg-destructive/10 p-3 font-semibold text-destructive">
          Voided {fmtDateTime(o.voidedAt)} by {o.voidedBy?.displayName ?? "—"}
          {o.voidApprovedBy ? `, approved by ${o.voidApprovedBy.displayName}` : ""}. Reason: {o.voidReason}
        </p>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <Table head={["Item", "Qty", "Unit price", "Refunded", "Line total"]}>
            {o.lines.map((l) => (
              <tr key={l.id}>
                <td className={td}>
                  <p className="font-semibold">{l.productName}</p>
                  {l.modifiers.length ? <p className="text-sm text-muted-foreground">{l.modifiers.map((m) => m.name).join(", ")}</p> : null}
                  {l.priceOverrideReason ? (
                    <p className="text-sm text-warning">
                      Price changed from <Peso value={l.originalUnitPrice} />: {l.priceOverrideReason}
                    </p>
                  ) : null}
                  {l.note ? <p className="text-sm text-muted-foreground">Note: {l.note}</p> : null}
                </td>
                <td className={tdNum}>{l.quantity}</td>
                <td className={tdNum}>
                  <Peso value={l.unitPrice} />
                </td>
                <td className={tdNum}>{l.quantityRefunded !== "0" ? l.quantityRefunded : "—"}</td>
                <td className={tdNum}>
                  <Peso value={l.lineTotal} />
                </td>
              </tr>
            ))}
          </Table>

          {o.discounts.length ? (
            <Card title="Discounts" className="mt-6">
              <ul className="flex flex-col gap-2">
                {o.discounts.map((x) => (
                  <li key={x.id} className="flex flex-wrap justify-between gap-2">
                    <span>
                      <Badge>{SCOPE[x.scope] ?? x.scope}</Badge> {x.kind === "PERCENT" ? `${Number((Number(x.value) * 100).toFixed(2))}%` : <Peso value={x.value} />}
                      {x.beneficiaryName ? ` · ${x.beneficiaryName} (ID ${x.beneficiaryIdNo})` : ""}
                      {x.reason ? ` · ${x.reason}` : ""}
                    </span>
                    <Peso value={x.amount} />
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {o.refunds.length ? (
            <Card title="Refunds" className="mt-6">
              <ul className="flex flex-col divide-y divide-border">
                {o.refunds.map((r) => (
                  <li key={r.id} className="py-2">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="font-semibold">
                        Refund {r.refundNumber ?? ""} · {fmtDateTime(r.createdAt)}
                      </span>
                      <span className="font-semibold">
                        <Peso value={r.amount} />
                      </span>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {r.reason} · by {r.createdBy.displayName}
                      {r.approvedBy ? `, approved by ${r.approvedBy.displayName}` : ""} · {r.restock ? "restocked" : "not restocked"} ·{" "}
                      {r.tenders.map((t) => `${METHOD[t.method]} ${t.status.toLowerCase()}`).join(", ")}
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>

        <div className="flex flex-col gap-6">
          <Card title="Totals">
            <dl className="grid grid-cols-2 gap-y-1.5">
              {totals.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="text-right">
                    <Peso value={v} />
                  </dd>
                </div>
              ))}
              <dt className="mt-2 font-heading text-lg font-semibold">Total</dt>
              <dd className="mt-2 text-right font-heading text-lg font-semibold">
                <Peso value={o.totalAmount} />
              </dd>
            </dl>
          </Card>
          <Card title="Payments">
            {o.payments.length ? (
              <ul className="flex flex-col divide-y divide-border">
                {o.payments.map((p) => (
                  <li key={p.id} className="py-2">
                    <div className="flex justify-between gap-2">
                      <span className="font-semibold">{METHOD[p.method]}</span>
                      <Peso value={p.amountApplied} />
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {p.status.toLowerCase().replace("_", " ")} · {p.receivedBy.displayName}
                      {p.method === "CASH" ? ` · tendered ${p.amountTendered}, change ${p.changeGiven}` : ""}
                      {p.referenceNumber ? ` · ref ${p.referenceNumber}` : ""}
                      {p.manualChannel ? ` · ${p.manualChannel}` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">No payments.</p>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
