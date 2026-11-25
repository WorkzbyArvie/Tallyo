"use client";

import { Barcode, LayoutGrid, Search } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { cn, formatPeso } from "@/lib/utils";
import type { Product } from "./types";

/** Left panel: category filter, search, product grid, or a dedicated scan field. */
export function Catalog({
  products,
  categories,
  scanEnabled,
  mode,
  onModeChange,
  onPick,
  onScan,
}: {
  products: Product[];
  categories: { id: string; name: string }[];
  scanEnabled: boolean;
  mode: "grid" | "scan";
  onModeChange: (m: "grid" | "scan") => void;
  onPick: (p: Product) => void;
  onScan: (code: string) => boolean;
}) {
  const [category, setCategory] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [scanValue, setScanValue] = useState("");
  const [scanError, setScanError] = useState<string | null>(null);
  const scanRef = useRef<HTMLInputElement>(null);

  const usedCategories = useMemo(() => categories.filter((c) => products.some((p) => p.categoryId === c.id)), [categories, products]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => (!category || p.categoryId === category) && (!q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || p.barcode === q));
  }, [products, category, query]);

  return (
    <section aria-label="Products" className="flex min-h-0 flex-1 flex-col gap-3 p-4">
      <div className="flex items-center gap-2">
        {scanEnabled ? (
          <div className="flex rounded-lg border-2 border-border bg-card p-1" role="radiogroup" aria-label="Catalog mode">
            {(
              [
                ["grid", "Grid", LayoutGrid],
                ["scan", "Scan", Barcode],
              ] as const
            ).map(([m, label, Icon]) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => {
                  onModeChange(m);
                  if (m === "scan") setTimeout(() => scanRef.current?.focus(), 0);
                }}
                className={cn("flex h-10 cursor-pointer items-center gap-2 rounded-md px-3 font-semibold", mode === m ? "bg-primary text-primary-foreground" : "hover:bg-muted")}
              >
                <Icon className="size-5" aria-hidden />
                {label}
              </button>
            ))}
          </div>
        ) : null}
        {mode === "grid" ? (
          <label className="relative flex-1">
            <span className="sr-only">Search products</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name or SKU"
              className="h-12 w-full rounded-lg border-2 border-input bg-card pl-10 pr-3 text-base"
            />
          </label>
        ) : null}
      </div>

      {mode === "scan" ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const code = scanValue.trim();
            if (!code) return;
            const ok = onScan(code);
            setScanError(ok ? null : `No product with barcode or SKU "${code}"`);
            setScanValue("");
          }}
        >
          <label htmlFor="scan" className="text-sm font-semibold">
            Scan a barcode or type a SKU, then press Enter
          </label>
          <input
            id="scan"
            ref={scanRef}
            autoFocus
            inputMode="numeric"
            autoComplete="off"
            value={scanValue}
            onChange={(e) => setScanValue(e.target.value)}
            aria-invalid={scanError ? true : undefined}
            aria-describedby="scan-msg"
            className="h-16 rounded-lg border-2 border-input bg-card px-4 font-heading text-2xl tabular aria-[invalid=true]:border-destructive"
          />
          <p id="scan-msg" role="alert" className="min-h-6 text-sm font-semibold text-destructive">
            {scanError}
          </p>
        </form>
      ) : (
        <>
          <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Categories">
            {[{ id: null as string | null, name: "All" }, ...usedCategories].map((c) => (
              <button
                key={c.id ?? "all"}
                type="button"
                role="tab"
                aria-selected={category === c.id}
                onClick={() => setCategory(c.id)}
                className={cn(
                  "h-11 shrink-0 cursor-pointer rounded-full border-2 px-4 font-semibold",
                  category === c.id ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted",
                )}
              >
                {c.name}
              </button>
            ))}
          </div>
          {visible.length === 0 ? (
            <p className="py-12 text-center text-muted-foreground">No products match.</p>
          ) : (
            <ul className="grid min-h-0 flex-1 auto-rows-min grid-cols-2 gap-3 overflow-y-auto pb-4 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
              {visible.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => onPick(p)}
                    className="flex h-28 w-full cursor-pointer flex-col justify-between rounded-lg border-2 border-border bg-card p-3 text-left transition-colors duration-150 hover:border-primary active:bg-muted"
                  >
                    <span className="line-clamp-2 text-base font-semibold leading-snug">{p.name}</span>
                    <span className="flex items-end justify-between gap-2">
                      <span className="font-heading text-lg font-semibold tabular">{formatPeso(p.price)}</span>
                      {p.taxType !== "VATABLE" ? <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-semibold">{p.taxType === "VAT_EXEMPT" ? "VAT-exempt" : "Zero-rated"}</span> : null}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
