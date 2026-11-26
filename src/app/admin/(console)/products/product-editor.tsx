"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { ErrorText, selectCls, Toggle, useAction } from "@/components/admin/client";
import { api } from "@/components/pos/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";

interface Product {
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  price: string;
  cost: string | null;
  taxType: "VATABLE" | "VAT_EXEMPT" | "ZERO_RATED";
  scPwdEligible: boolean;
  isSellable: boolean;
  trackStock: boolean;
  isActive: boolean;
  categoryId: string | null;
  baseUnitId: string;
}

const MONEY = /^\d{1,10}(\.\d{1,2})?$/;
const money2 = (v: string | null) => (v == null ? "" : String(Number(v)));

export function ProductEditor({ product, categories, units }: { product: Product | null; categories: { id: string; name: string }[]; units: { id: string; code: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const blank = { name: "", sku: "", barcode: "", price: "", cost: "", categoryId: categories[0]?.id ?? "", baseUnitId: units.find((u) => u.code === "pc")?.id ?? units[0]?.id ?? "", taxType: "VATABLE" as Product["taxType"] };
  const [f, setF] = useState(blank);
  const [flags, setFlags] = useState({ scPwdEligible: true, isSellable: true, trackStock: true, isActive: true });
  const [newCat, setNewCat] = useState("");
  const { busy, error, setError, call } = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  const show = () => {
    setError(null);
    setNewCat("");
    if (product) {
      setF({ name: product.name, sku: product.sku, barcode: product.barcode ?? "", price: money2(product.price), cost: money2(product.cost), categoryId: product.categoryId ?? "", baseUnitId: product.baseUnitId, taxType: product.taxType });
      setFlags({ scPwdEligible: product.scPwdEligible, isSellable: product.isSellable, trackStock: product.trackStock, isActive: product.isActive });
    } else {
      setF(blank);
      setFlags({ scPwdEligible: true, isSellable: true, trackStock: true, isActive: true });
    }
    setOpen(true);
  };

  const save = async () => {
    if (flags.isSellable && !MONEY.test(f.price)) return setError("Enter a price like 120 or 120.50");
    if (f.cost && !MONEY.test(f.cost)) return setError("Cost must be an amount like 45.50");
    let categoryId = f.categoryId || null;
    if (newCat.trim()) {
      const c = await call(() => api<{ id: string }>("/api/admin/categories", { body: { name: newCat.trim() } }), { refresh: false });
      if (!c) return;
      categoryId = c.id;
    }
    const body = { name: f.name, sku: f.sku, barcode: f.barcode || null, price: flags.isSellable ? f.price : "0", cost: f.cost || null, categoryId, baseUnitId: f.baseUnitId, taxType: f.taxType, ...flags };
    const ok = await call(() => (product ? api(`/api/admin/products/${product.id}`, { method: "PUT", body }) : api("/api/admin/products", { body })));
    if (ok) setOpen(false);
  };

  return (
    <>
      {product ? (
        <Button size="sm" onClick={show}>
          Edit
        </Button>
      ) : (
        <Button variant="charge" onClick={show}>
          <Plus aria-hidden /> Add product
        </Button>
      )}
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent title={product ? `Edit ${product.name}` : "Add product"}>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <Field label="Name" value={f.name} onChange={set("name")} required maxLength={120} autoFocus />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="SKU" value={f.sku} onChange={set("sku")} required maxLength={40} hint="Your own short code, e.g. LATTE" />
              <Field label="Barcode (optional)" value={f.barcode} onChange={set("barcode")} maxLength={64} inputMode="numeric" />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Price (₱)" value={f.price} onChange={set("price")} inputMode="decimal" disabled={!flags.isSellable} hint="As shown on the menu (VAT-inclusive if your prices include VAT)" />
              <Field label="Cost (₱, optional)" value={f.cost} onChange={set("cost")} inputMode="decimal" />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-sm font-semibold">
                Category
                <select value={f.categoryId} onChange={set("categoryId")} className={selectCls} disabled={!!newCat.trim()}>
                  <option value="">None</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <Field label="…or new category" value={newCat} onChange={(e) => setNewCat(e.target.value)} maxLength={60} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-sm font-semibold">
                Unit
                <select value={f.baseUnitId} onChange={set("baseUnitId")} className={selectCls}>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.code})
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-semibold">
                Tax
                <select value={f.taxType} onChange={set("taxType")} className={selectCls}>
                  <option value="VATABLE">VATable (12%)</option>
                  <option value="VAT_EXEMPT">VAT-exempt</option>
                  <option value="ZERO_RATED">Zero-rated</option>
                </select>
              </label>
            </div>
            <div className="divide-y divide-border">
              <Toggle label="Sold at the register" description="Off for ingredients used only in recipes." checked={flags.isSellable} onChange={(v) => setFlags((s) => ({ ...s, isSellable: v }))} />
              <Toggle label="Track stock" checked={flags.trackStock} onChange={(v) => setFlags((s) => ({ ...s, trackStock: v }))} />
              <Toggle label="SC/PWD discount applies" checked={flags.scPwdEligible} onChange={(v) => setFlags((s) => ({ ...s, scPwdEligible: v }))} />
              <Toggle label="Active" description="Hidden items stay in reports but disappear from the register." checked={flags.isActive} onChange={(v) => setFlags((s) => ({ ...s, isActive: v }))} />
            </div>
            <ErrorText error={error} />
            <Button type="submit" variant="charge" size="lg" disabled={busy || !f.name.trim() || !f.sku.trim()}>
              {busy ? "Saving…" : product ? "Save changes" : "Add product"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
