import { Badge, NoAccess, PageHeader, Peso, Table, fmtDateTime, td, tdNum } from "@/components/admin/ui";
import { loadPage } from "@/server/admin";
import { listBranches, listTerminals } from "@/server/services/backoffice";
import { PairTerminal, RevokeTerminal } from "./terminal-actions";

export default async function TerminalsPage() {
  const res = await loadPage(async (ctx) => ({ terminals: await listTerminals(ctx), branches: await listBranches(ctx) }));
  if (res.forbidden) return <NoAccess what="terminals" />;
  const { terminals, branches } = res.data;

  return (
    <>
      <PageHeader
        title="Terminals"
        description="Each register is paired once with a device token. Only a hash of the token is stored; revoking a terminal signs it out immediately."
        actions={<PairTerminal branches={branches} />}
      />
      <Table head={["Register", "Code", "Branch", "Status", "Last seen", "Last receipt", "Z count", "Grand total", ""]} empty={terminals.length ? false : "No terminals yet. Add one to start selling."}>
        {terminals.map((t) => (
          <tr key={t.id}>
            <td className={`${td} font-semibold`}>{t.name}</td>
            <td className={td}>{t.code}</td>
            <td className={td}>{t.branch.name}</td>
            <td className={td}>{t.status === "ACTIVE" ? <Badge tone="good">Active</Badge> : <Badge tone="bad">Revoked</Badge>}</td>
            <td className={td}>{fmtDateTime(t.lastSeenAt)}</td>
            <td className={tdNum}>{t.lastReceiptNumber}</td>
            <td className={tdNum}>{t.lastZCounter}</td>
            <td className={tdNum}>
              <Peso value={t.grandTotalAccumulated} />
            </td>
            <td className="px-3 py-1.5 text-right">{t.status === "ACTIVE" ? <RevokeTerminal id={t.id} name={t.name} /> : null}</td>
          </tr>
        ))}
      </Table>
    </>
  );
}
