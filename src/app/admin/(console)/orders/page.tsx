import Link from "next/link";
import { FilterBar, FilterField, NoAccess, OrderStatusBadge, PageHeader, Peso, Table, fmtDateTime, inputCls, submitCls, td, tdNum } from "@/components/admin/ui";
import { loadPage } from "@/server/admin";
import { dayString, listOrders, parseDay } from "@/server/services/backoffice";

const STATUSES = [
  ["", "All statuses"],
  ["COMPLETED", "Completed"],
  ["PARTIALLY_REFUNDED", "Partly refunded"],
  ["REFUNDED", "Refunded"],
  ["VOIDED", "Voided"],
  ["PARTIALLY_PAID", "Partly paid"],
  ["PARKED", "Parked"],
  ["OPEN", "Open"],
] as const;

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ day?: string; status?: string; q?: string }> }) {
  const sp = await searchParams;
  const day = parseDay(sp.day);
  const { data, forbidden } = await loadPage((ctx) => listOrders(ctx, { day, status: sp.status ?? null, q: sp.q ?? null }));
  if (forbidden) return <NoAccess what="orders" />;

  return (
    <>
      <PageHeader title="Orders" description="Every sale, void and refund. Refunds are done at the register (Order history → Refund), because cash leaves a drawer." />
      <FilterBar>
        <FilterField label="Day">
          <input type="date" name="day" defaultValue={dayString(day)} className={inputCls} />
        </FilterField>
        <FilterField label="Status">
          <select name="status" defaultValue={sp.status ?? ""} className={inputCls}>
            {STATUSES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Receipt or order no. (all days)">
          <input type="search" name="q" defaultValue={sp.q ?? ""} className={inputCls} />
        </FilterField>
        <button className={submitCls}>Filter</button>
      </FilterBar>

      <Table head={["Time", "Order", "Receipt", "Register", "Cashier", "Status", "Total", "Refunded"]} empty={data.length ? false : "No orders match."}>
        {data.map((o) => (
          <tr key={o.id} className="hover:bg-muted">
            <td className={td}>{fmtDateTime(o.createdAt)}</td>
            <td className={td}>
              <Link href={`/admin/orders/${o.id}`} className="font-semibold underline underline-offset-4">
                {o.orderNumber}
              </Link>
            </td>
            <td className={td}>{o.receiptNumber ?? "—"}</td>
            <td className={td}>{o.terminal.name}</td>
            <td className={td}>{o.createdBy.displayName}</td>
            <td className={td}>
              <OrderStatusBadge status={o.status} />
            </td>
            <td className={tdNum}>
              <Peso value={o.totalAmount} />
            </td>
            <td className={tdNum}>{o.amountRefunded !== "0" ? <Peso value={o.amountRefunded} /> : "—"}</td>
          </tr>
        ))}
      </Table>
      {data.length >= 300 ? <p className="mt-2 text-sm text-muted-foreground">Showing the latest 300. Narrow the filter to see more.</p> : null}
    </>
  );
}
