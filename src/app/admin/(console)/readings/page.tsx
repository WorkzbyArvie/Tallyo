import { Badge, Card, NoAccess, PageHeader, Peso, Table, fmtDateTime, td, tdNum } from "@/components/admin/ui";
import { loadPage } from "@/server/admin";
import { listReadings, listShifts } from "@/server/services/backoffice";

export default async function ReadingsPage() {
  const res = await loadPage(async (ctx) => ({ readings: await listReadings(ctx), shifts: await listShifts(ctx) }));
  if (res.forbidden) return <NoAccess what="shifts and readings" />;
  const { readings, shifts } = res.data;

  return (
    <>
      <PageHeader
        title="Shifts & readings"
        description="X readings are mid-shift snapshots. A Z reading closes the day for a register: it is numbered, cannot be repeated for the same period, and carries the non-resettable grand total. Generate the Z reading at the register after closing the shift."
      />

      <Card title="Z and X readings">
        <Table head={["When", "Register", "Type", "Receipts", "Gross", "Net", "VAT", "Voids", "Refunds", "Grand total (begin → end)", "By"]} empty={readings.length ? false : "No readings yet."}>
          {readings.map((r) => (
            <tr key={r.id}>
              <td className={td}>{fmtDateTime(r.createdAt)}</td>
              <td className={td}>{r.terminal.name}</td>
              <td className={td}>{r.type === "Z" ? <Badge tone="good">Z #{r.zCounter}</Badge> : <Badge>X</Badge>}</td>
              <td className={td}>{r.beginningReceipt ? `${r.beginningReceipt}–${r.endingReceipt}` : "—"}</td>
              <td className={tdNum}>
                <Peso value={r.grossSales} />
              </td>
              <td className={tdNum}>
                <Peso value={r.netSales} />
              </td>
              <td className={tdNum}>
                <Peso value={r.vatAmount} />
              </td>
              <td className={tdNum}>
                <Peso value={r.voidTotal} />
              </td>
              <td className={tdNum}>
                <Peso value={r.refundTotal} />
              </td>
              <td className={tdNum}>
                <Peso value={r.beginningGrandTotal} /> → <Peso value={r.endingGrandTotal} />
              </td>
              <td className={td}>{r.generatedBy.displayName}</td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title="Shifts" className="mt-6">
        <Table head={["Register", "Opened", "Closed", "Opening float", "Counted", "Expected", "Over / short"]} empty={shifts.length ? false : "No shifts yet."}>
          {shifts.map((s) => {
            const v = s.variance;
            return (
              <tr key={s.id}>
                <td className={td}>{s.terminal.name}</td>
                <td className={td}>
                  {fmtDateTime(s.openedAt)}
                  <span className="block text-xs text-muted-foreground">{s.openedBy.displayName}</span>
                </td>
                <td className={td}>
                  {s.status === "OPEN" ? (
                    <Badge tone="warn">Open</Badge>
                  ) : (
                    <>
                      {fmtDateTime(s.closedAt)}
                      <span className="block text-xs text-muted-foreground">{s.closedBy?.displayName}</span>
                    </>
                  )}
                </td>
                <td className={tdNum}>
                  <Peso value={s.openingFloat} />
                </td>
                <td className={tdNum}>{s.countedCash ? <Peso value={s.countedCash} /> : "—"}</td>
                <td className={tdNum}>{s.expectedCash ? <Peso value={s.expectedCash} /> : "—"}</td>
                <td className={tdNum}>
                  {v == null ? "—" : v === "0" || v === "0.00" ? <Badge tone="good">Balanced</Badge> : <Badge tone={v.startsWith("-") ? "bad" : "warn"}><Peso value={v} /></Badge>}
                </td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </>
  );
}
