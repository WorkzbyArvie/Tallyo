import { Badge, FilterBar, FilterField, NoAccess, PageHeader, Table, fmtDateTime, fmtMinutes, fmtTime, inputCls, submitCls, td, tdNum } from "@/components/admin/ui";
import { loadPage } from "@/server/admin";
import { dayString, listAttendance, parseDay } from "@/server/services/backoffice";

export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const sp = await searchParams;
  const to = parseDay(sp.to);
  const from = sp.from ? parseDay(sp.from) : new Date(to.getTime() - 6 * 24 * 3600_000);
  const toExclusive = new Date(to.getTime() + 24 * 3600_000);
  const res = await loadPage((ctx) => listAttendance(ctx, { from, to: toExclusive }));
  if (res.forbidden) return <NoAccess what="attendance" />;
  const rows = res.data;

  const totals = new Map<string, { name: string; worked: number; late: number; ot: number; days: number }>();
  for (const r of rows) {
    const t = totals.get(r.staffId) ?? { name: r.staff.displayName, worked: 0, late: 0, ot: 0, days: 0 };
    t.worked += r.workedMinutes ?? 0;
    t.late += r.lateMinutes ?? 0;
    t.ot += r.overtimeMinutes ?? 0;
    t.days += 1;
    totals.set(r.staffId, t);
  }

  return (
    <>
      <PageHeader title="Attendance" description="Clock-ins and outs from the register lock screen. Late, undertime and overtime are computed against the staff schedule." />
      <FilterBar>
        <FilterField label="From">
          <input type="date" name="from" defaultValue={dayString(from)} className={inputCls} />
        </FilterField>
        <FilterField label="To">
          <input type="date" name="to" defaultValue={dayString(to)} className={inputCls} />
        </FilterField>
        <button className={submitCls}>Show</button>
      </FilterBar>

      {totals.size ? (
        <div className="mb-6">
          <Table head={["Staff", "Shifts", "Worked", "Late", "Overtime"]}>
            {[...totals.values()].map((t) => (
              <tr key={t.name}>
                <td className={td}>{t.name}</td>
                <td className={tdNum}>{t.days}</td>
                <td className={tdNum}>{fmtMinutes(t.worked)}</td>
                <td className={tdNum}>{fmtMinutes(t.late)}</td>
                <td className={tdNum}>{fmtMinutes(t.ot)}</td>
              </tr>
            ))}
          </Table>
        </div>
      ) : null}

      <Table head={["Staff", "Branch", "In", "Out", "Breaks", "Worked", "Late", "Undertime", "Overtime", ""]} empty={rows.length ? false : "No attendance in this range."}>
        {rows.map((r) => (
          <tr key={r.id}>
            <td className={td}>
              {r.staff.displayName}
              <span className="block text-xs text-muted-foreground">{r.staff.employeeCode}</span>
            </td>
            <td className={td}>{r.branch.name}</td>
            <td className={td}>{fmtDateTime(r.clockInAt)}</td>
            <td className={td}>{r.clockOutAt ? fmtTime(r.clockOutAt) : <Badge tone="warn">{r.status === "ON_BREAK" ? "On break" : "Clocked in"}</Badge>}</td>
            <td className={tdNum}>{fmtMinutes(r.breakMinutes)}</td>
            <td className={tdNum}>{fmtMinutes(r.workedMinutes)}</td>
            <td className={tdNum}>{r.lateMinutes ? <Badge tone="warn">{fmtMinutes(r.lateMinutes)}</Badge> : "—"}</td>
            <td className={tdNum}>{r.undertimeMinutes ? fmtMinutes(r.undertimeMinutes) : "—"}</td>
            <td className={tdNum}>{r.overtimeMinutes ? fmtMinutes(r.overtimeMinutes) : "—"}</td>
            <td className={td}>{r.capturedOffline ? <Badge>offline punch</Badge> : null}</td>
          </tr>
        ))}
      </Table>
    </>
  );
}
