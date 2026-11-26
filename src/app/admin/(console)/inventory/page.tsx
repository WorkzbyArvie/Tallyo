import { Badge, Card, FilterBar, FilterField, NoAccess, PageHeader, Table, fmtDateTime, inputCls, submitCls, td, tdNum } from "@/components/admin/ui";
import { loadPage } from "@/server/admin";
import { listBranches, stockLedger, stockOverview } from "@/server/services/backoffice";
import { hasPermission } from "@/domain/rbac/permissions";
import { StockActions } from "./stock-actions";

const MOVE: Record<string, string> = {
  SALE: "Sale",
  RECIPE_DEDUCTION: "Used in a recipe",
  RESTOCK: "Restock",
  SPOILAGE: "Spoilage",
  RETURN: "Return / void restock",
  ADJUSTMENT: "Count adjustment",
  TRANSFER_OUT: "Transfer out",
  TRANSFER_IN: "Transfer in",
};

export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ branch?: string; product?: string }> }) {
  const sp = await searchParams;
  const res = await loadPage(async (ctx) => {
    const branches = await listBranches(ctx);
    const branchId = branches.find((b) => b.id === sp.branch)?.id ?? branches[0]?.id;
    if (!branchId) return { branches, branchId: null, stock: [], ledger: [] };
    const [stock, ledger] = await Promise.all([stockOverview(ctx, branchId), stockLedger(ctx, { branchId, productId: sp.product ?? null })]);
    return { branches, branchId, stock, ledger };
  });
  if (res.forbidden) return <NoAccess what="inventory" />;
  const { branches, branchId, stock, ledger } = res.data;
  const canAdjust = hasPermission(res.ctx.permissions, "stock.adjust");
  const filtered = sp.product ? stock.find((s) => s.id === sp.product) : null;

  return (
    <>
      <PageHeader title="Inventory" description="On-hand stock per branch. Every change is written to an append-only ledger; nothing is edited in place." />
      {branches.length > 1 ? (
        <FilterBar>
          <FilterField label="Branch">
            <select name="branch" defaultValue={branchId ?? ""} className={inputCls}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </FilterField>
          <button className={submitCls}>Show</button>
        </FilterBar>
      ) : null}

      {branchId ? (
        <div className="grid gap-6 2xl:grid-cols-2">
          <Card title="Stock on hand">
            <p className="mb-3 text-sm text-muted-foreground">Drinks made from a recipe are not listed: selling them deducts their ingredients below.</p>
            <Table head={["Item", "SKU", "On hand", "Reorder at", ""]} empty={stock.length ? false : "No stock-tracked items."}>
              {stock.map((s) => (
                <tr key={s.id}>
                  <td className={td}>
                    <a href={`?branch=${branchId}&product=${s.id}`} className="font-semibold underline underline-offset-4">
                      {s.name}
                    </a>
                    {!s.isSellable ? <span className="ml-2 text-xs text-muted-foreground">ingredient</span> : null}
                  </td>
                  <td className={td}>{s.sku}</td>
                  <td className={tdNum}>
                    {s.low ? (
                      <Badge tone="warn">
                        {s.quantity} {s.unit}
                      </Badge>
                    ) : (
                      `${s.quantity} ${s.unit}`
                    )}
                  </td>
                  <td className={tdNum}>{s.reorderPoint ? `${s.reorderPoint} ${s.unit}` : "—"}</td>
                  <td className="px-3 py-1.5 text-right">
                    {canAdjust ? <StockActions branchId={branchId} product={{ id: s.id, name: s.name, unit: s.unit, quantity: s.quantity, reorderPoint: s.reorderPoint }} /> : null}
                  </td>
                </tr>
              ))}
            </Table>
          </Card>

          <Card title={filtered ? `Ledger: ${filtered.name}` : "Ledger (latest 300)"} actions={filtered ? <a href={`?branch=${branchId}`} className="text-sm font-semibold underline">Show all</a> : null}>
            <Table head={["When", "Item", "Movement", "Change", "Balance", "By"]} empty={ledger.length ? false : "No movements yet."}>
              {ledger.map((e) => (
                <tr key={e.id}>
                  <td className={td}>{fmtDateTime(e.createdAt)}</td>
                  <td className={td}>{e.product.name}</td>
                  <td className={td}>
                    {MOVE[e.movementType] ?? e.movementType}
                    {e.reasonCode ? <span className="block text-xs text-muted-foreground">{e.reasonCode}{e.note ? ` · ${e.note}` : ""}</span> : null}
                  </td>
                  <td className={`${tdNum} ${e.quantityDelta.startsWith("-") ? "text-destructive" : "text-charge"}`}>
                    {e.quantityDelta.startsWith("-") ? "" : "+"}
                    {e.quantityDelta} {e.product.baseUnit.code}
                  </td>
                  <td className={tdNum}>{e.balanceAfter}</td>
                  <td className={td}>
                    {e.createdBy?.displayName ?? "System"}
                    {e.approvedBy ? <span className="block text-xs text-muted-foreground">approved by {e.approvedBy.displayName}</span> : null}
                  </td>
                </tr>
              ))}
            </Table>
          </Card>
        </div>
      ) : (
        <p className="text-muted-foreground">No active branch.</p>
      )}
    </>
  );
}
