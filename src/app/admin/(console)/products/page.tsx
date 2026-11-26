import { Badge, NoAccess, PageHeader, Peso, Table, td, tdNum } from "@/components/admin/ui";
import { loadPage } from "@/server/admin";
import { listCatalog } from "@/server/services/backoffice";
import { ProductEditor } from "./product-editor";

const TAX: Record<string, string> = { VATABLE: "VAT", VAT_EXEMPT: "VAT-exempt", ZERO_RATED: "Zero-rated" };

export default async function ProductsPage() {
  const res = await loadPage((ctx) => listCatalog(ctx));
  if (res.forbidden) return <NoAccess what="the product catalog" />;
  const { products, categories, units } = res.data;
  return (
    <>
      <PageHeader
        title="Products"
        description="What you sell and the ingredients you track. Price changes apply to new orders only; past receipts keep the price they were sold at. Add opening stock under Inventory."
        actions={<ProductEditor categories={categories} units={units} product={null} />}
      />
      <Table head={["Item", "SKU", "Barcode", "Category", "Price", "Tax", "Status", ""]} empty={products.length ? false : "No products yet. Add your first one."}>
        {products.map((p) => (
          <tr key={p.id} className={p.isActive ? undefined : "opacity-60"}>
            <td className={td}>
              <span className="font-semibold">{p.name}</span>
              {!p.isSellable ? <span className="ml-2 text-xs text-muted-foreground">ingredient</span> : null}
              {p.isRecipe ? <span className="ml-2 text-xs text-muted-foreground">recipe</span> : null}
            </td>
            <td className={td}>{p.sku}</td>
            <td className={td}>{p.barcode ?? "—"}</td>
            <td className={td}>{p.category?.name ?? "—"}</td>
            <td className={tdNum}>{p.isSellable ? <Peso value={p.price} /> : "—"}</td>
            <td className={td}>{TAX[p.taxType]}{p.scPwdEligible ? "" : " · no SC/PWD"}</td>
            <td className={td}>{p.isActive ? <Badge tone="good">Active</Badge> : <Badge>Hidden</Badge>}</td>
            <td className="px-3 py-1.5 text-right">
              <ProductEditor categories={categories} units={units} product={p} />
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}
