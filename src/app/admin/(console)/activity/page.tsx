import { Badge, FilterBar, FilterField, NoAccess, PageHeader, Table, fmtDateTime, inputCls, submitCls, td } from "@/components/admin/ui";
import { loadPage } from "@/server/admin";
import { prisma } from "@/server/db";
import { ACTIVITY_GROUPS, dayString, listActivity, parseDay } from "@/server/services/backoffice";

const LABEL: Record<string, string> = {
  AUTH_TERMINAL_PAIRED: "Terminal paired",
  AUTH_PIN_LOGIN: "Signed in",
  AUTH_PIN_FAILED: "Wrong PIN",
  AUTH_PIN_LOCKED: "PIN locked out",
  AUTH_LOGOUT: "Locked register",
  AUTH_IDLE_LOCK: "Idle auto-lock",
  SHIFT_OPENED: "Shift opened",
  SHIFT_CLOSED: "Shift closed",
  CASH_IN: "Cash in",
  CASH_OUT: "Cash out",
  NO_SALE_DRAWER_OPEN: "Drawer opened (no sale)",
  X_READING: "X reading",
  Z_READING: "Z reading",
  ORDER_CREATED: "Order created",
  ORDER_PARKED: "Order parked",
  ORDER_COMPLETED: "Order completed",
  ORDER_VOIDED: "Order voided",
  ORDER_REFUNDED_PARTIAL: "Partial refund",
  ORDER_REFUNDED_FULL: "Full refund",
  PRICE_OVERRIDE: "Price changed",
  DISCOUNT_APPLIED: "Discount applied",
  PAYMENT_CAPTURED: "Payment received",
  PAYMENT_FAILED: "Payment failed",
  STOCK_ADJUSTED: "Stock adjusted",
  STOCK_TRANSFERRED: "Stock transferred",
  MODULE_ENABLED: "Module turned on",
  MODULE_DISABLED: "Module turned off",
  ATTENDANCE_CLOCK_IN: "Clock in",
  ATTENDANCE_CLOCK_OUT: "Clock out",
  ATTENDANCE_BREAK_START: "Break start",
  ATTENDANCE_BREAK_END: "Break end",
  STAFF_CREATED: "Staff added",
  STAFF_UPDATED: "Staff changed",
  SETTINGS_UPDATED: "Settings changed",
  GATEWAY_CREDENTIAL_UPDATED: "Payment keys changed",
};
const SENSITIVE = new Set(["ORDER_VOIDED", "ORDER_REFUNDED_PARTIAL", "ORDER_REFUNDED_FULL", "PRICE_OVERRIDE", "NO_SALE_DRAWER_OPEN", "AUTH_PIN_LOCKED", "STOCK_ADJUSTED", "GATEWAY_CREDENTIAL_UPDATED"]);

/** Compact, human-readable metadata (values only; the log never contains secrets or PINs). */
function describe(meta: unknown): string {
  if (!meta || typeof meta !== "object") return "";
  return Object.entries(meta as Record<string, unknown>)
    .filter(([, v]) => v !== null && v !== undefined && v !== "" && typeof v !== "object")
    .map(([k, v]) => `${k}: ${String(v)}`)
    .join(" · ");
}

export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ group?: string; staff?: string; day?: string }> }) {
  const sp = await searchParams;
  const day = sp.day ? parseDay(sp.day) : null;
  const res = await loadPage(async (ctx) => ({
    rows: await listActivity(ctx, { group: sp.group ?? null, staffId: sp.staff ?? null, day }),
    staff: await prisma.staff.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { displayName: "asc" }, select: { id: true, displayName: true } }),
  }));
  if (res.forbidden) return <NoAccess what="the activity log" />;
  const { rows, staff } = res.data;

  return (
    <>
      <PageHeader title="Activity log" description="Who did what, and who approved it. This log is append-only: the database refuses edits and deletes." />
      <FilterBar>
        <FilterField label="Type">
          <select name="group" defaultValue={sp.group ?? ""} className={inputCls}>
            <option value="">Everything</option>
            {Object.keys(ACTIVITY_GROUPS).map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Staff (as actor or approver)">
          <select name="staff" defaultValue={sp.staff ?? ""} className={inputCls}>
            <option value="">Anyone</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.displayName}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Day (optional)">
          <input type="date" name="day" defaultValue={day ? dayString(day) : ""} className={inputCls} />
        </FilterField>
        <button className={submitCls}>Filter</button>
      </FilterBar>

      <Table head={["When", "What", "Who", "Approved by", "Where", "Details"]} empty={rows.length ? false : "Nothing logged for this filter."}>
        {rows.map((r) => (
          <tr key={r.id}>
            <td className={`${td} whitespace-nowrap`}>{fmtDateTime(r.createdAt)}</td>
            <td className={td}>{SENSITIVE.has(r.actionType) ? <Badge tone="warn">{LABEL[r.actionType] ?? r.actionType}</Badge> : (LABEL[r.actionType] ?? r.actionType)}</td>
            <td className={td}>{r.actor?.displayName ?? "System"}</td>
            <td className={td}>{r.approver?.displayName ?? "—"}</td>
            <td className={td}>{r.terminal?.name ?? (r.ipAddress ? "Back office" : "—")}</td>
            <td className={`${td} max-w-md break-words text-muted-foreground`}>{describe(r.metadata)}</td>
          </tr>
        ))}
      </Table>
      {rows.length >= 400 ? <p className="mt-2 text-sm text-muted-foreground">Showing the latest 400 entries. Filter to narrow down.</p> : null}
    </>
  );
}
