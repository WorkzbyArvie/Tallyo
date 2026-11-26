import { reorderSchema, stockAdjustSchema } from "@/server/api/admin-schemas";
import { adminContext } from "@/server/admin";
import { parseBody, route } from "@/server/http";
import { assertBranch, setReorderPoint } from "@/server/services/backoffice";
import { adjustStock } from "@/server/services/stock";

export const runtime = "nodejs";

/** Restock / spoilage / count adjustment, written to the append-only ledger. */
export const POST = route(async (req) => {
  const ctx = await adminContext();
  const { branchId, ...b } = await parseBody(req, stockAdjustSchema);
  await assertBranch(ctx, branchId);
  return adjustStock({ ...ctx, branchId, terminalId: null }, { ...b, note: b.note ?? null, unitCost: b.unitCost ?? null });
});

export const PUT = route(async (req) => {
  const ctx = await adminContext();
  await setReorderPoint(ctx, await parseBody(req, reorderSchema));
  return { saved: true };
});
