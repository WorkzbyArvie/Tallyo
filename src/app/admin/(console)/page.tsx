import Link from "next/link";
import { Badge, Card, FilterBar, FilterField, NoAccess, PageHeader, Peso, Stat, Table, fmtDateTime, inputCls, submitCls, td, tdNum } from "@/components/admin/ui";
import { formatPeso } from "@/lib/utils";
import { loadPage } from "@/server/admin";
import { dashboard, parseDay } from "@/server/services/backoffice";

const METHOD: Record<string, string> = { CASH: "Cash", GATEWAY: "QR Ph / online", MANUAL_DIGITAL: "Bank / e-wallet" };

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const sp = await searchParams;
  const { data: d, forbidden } = await loadPage((ctx) => dashboard(ctx, parseDay(sp.day)));
  if (forbidden) return <NoAccess what="sales reports" />;

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={`Sales for ${d.day} (Asia/Manila).`}
        actions={
          <FilterBar>
            <FilterField label="Day">
              <input type="date" name="day" defaultValue={d.day} className={inputCls} />
            </FilterField>
            <button className={submitCls}>Show</button>
          </FilterBar>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Net sales" value={formatPeso(d.netSales)} hint={`Sales ${formatPeso(d.sales)} − refunds ${formatPeso(d.refunds)}`} tone="charge" />
        <Stat label="Transactions" value={String(d.transactions)} hint={`Average ticket ${formatPeso(d.averageTicket)}`} />
        <Stat label="VAT collected" value={formatPeso(d.vat)} />
        <Stat label="Discounts" value={formatPeso(d.discounts)} hint={`SC/PWD ${formatPeso(d.scPwdDiscounts)}`} />
        <Stat label="Refunds" value={formatPeso(d.refunds)} hint={`${d.refundCount} refund(s)`} tone={d.refundCount ? "warning" : undefined} />
        <Stat label="Voids" value={formatPeso(d.voids.amount)} hint={`${d.voids.count} voided order(s)`} tone={d.voids.count ? "warning" : undefined} />
        {Object.entries(METHOD).map(([k, label]) => (
          <Stat key={k} label={label} value={formatPeso(d.byMethod[k] ?? "0")} />
        ))}
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card title="Best sellers">
          {d.topProducts.length ? (
            <ol className="flex flex-col divide-y divide-border">
              {d.topProducts.map((p, i) => (
                <li key={p.name} className="flex items-center gap-3 py-2">
                  <span className="w-6 text-muted-foreground tabular">{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span>
                  <span className="text-sm text-muted-foreground tabular">× {p.quantity}</span>
                  <span className="w-28 text-right font-semibold"><Peso value={p.sales} /></span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-muted-foreground">No sales on this day.</p>
          )}
        </Card>

        <Card title="Registers with an open shift">
          {d.openShifts.length ? (
            <ul className="flex flex-col divide-y divide-border">
              {d.openShifts.map((s) => (
                <li key={s.id} className="flex justify-between gap-3 py-2">
                  <span className="font-semibold">{s.terminal.name}</span>
                  <span className="text-sm text-muted-foreground">
                    {s.openedBy.displayName} · since {fmtDateTime(s.openedAt)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">All shifts are closed.</p>
          )}
        </Card>

        <Card title="Low stock">
          {d.lowStock.length ? (
            <Table head={["Item", "Branch", "On hand", "Reorder at"]}>
              {d.lowStock.map((l) => (
                <tr key={`${l.product}-${l.branch}`}>
                  <td className={td}>{l.product}</td>
                  <td className={td}>{l.branch}</td>
                  <td className={tdNum}>
                    <Badge tone="warn">
                      {l.quantity} {l.unit}
                    </Badge>
                  </td>
                  <td className={tdNum}>
                    {l.reorderPoint} {l.unit}
                  </td>
                </tr>
              ))}
            </Table>
          ) : (
            <p className="text-muted-foreground">Nothing at or below its reorder point. Set reorder points under Inventory.</p>
          )}
        </Card>

        {d.failedRefunds.length ? (
          <Card title="Gateway refunds that failed">
            <p className="mb-3 text-sm text-muted-foreground">PayMongo rejected these refunds. Refund the customer another way (cash or transfer) and note it, or retry from the PayMongo dashboard.</p>
            <ul className="flex flex-col divide-y divide-border">
              {d.failedRefunds.map((f) => (
                <li key={f.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <Link href={`/admin/orders/${f.refund.order.id}`} className="font-semibold underline underline-offset-4">
                    {f.refund.order.orderNumber}
                  </Link>
                  <span className="text-sm text-muted-foreground">{f.refund.reason}</span>
                  <Peso value={f.amount} />
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>
    </>
  );
}
