"use client";

import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Dec } from "@/domain/money/decimal";
import { cn, formatPeso } from "@/lib/utils";
import type { Modifier, Product } from "./types";

/** Choose modifiers within each group's min/max before the item goes into the cart. */
export function ModifierDialog({ product, onClose, onAdd }: { product: Product | null; onClose: () => void; onAdd: (mods: Modifier[]) => void }) {
  const [picked, setPicked] = useState<Record<string, string[]>>({});

  useEffect(() => {
    // Preselect the first option of required single-choice groups (e.g. default size).
    if (!product) return;
    const init: Record<string, string[]> = {};
    for (const g of product.modifierGroups) init[g.id] = g.minSelect === 1 && g.maxSelect === 1 && g.modifiers[0] ? [g.modifiers[0].id] : [];
    setPicked(init);
  }, [product]);

  if (!product) return null;

  const toggle = (groupId: string, modId: string, max: number) =>
    setPicked((p) => {
      const cur = p[groupId] ?? [];
      if (cur.includes(modId)) return { ...p, [groupId]: cur.filter((x) => x !== modId) };
      if (max === 1) return { ...p, [groupId]: [modId] };
      if (cur.length >= max) return p;
      return { ...p, [groupId]: [...cur, modId] };
    });

  const invalid = product.modifierGroups.filter((g) => {
    const n = (picked[g.id] ?? []).length;
    return n < g.minSelect || n > g.maxSelect;
  });
  const chosen = product.modifierGroups.flatMap((g) => g.modifiers.filter((m) => (picked[g.id] ?? []).includes(m.id)));
  const unit = chosen.reduce((a, m) => a.plus(new Dec(m.priceDelta)), new Dec(product.price));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={product.name} description={`Base price ${formatPeso(product.price)}`}>
        <div className="flex flex-col gap-6">
          {product.modifierGroups.map((g) => {
            const n = (picked[g.id] ?? []).length;
            const rule = g.minSelect === g.maxSelect ? `Choose ${g.minSelect}` : g.minSelect > 0 ? `Choose ${g.minSelect}–${g.maxSelect}` : `Optional, up to ${g.maxSelect}`;
            return (
              <fieldset key={g.id}>
                <legend className="mb-2 flex w-full items-baseline justify-between">
                  <span className="font-heading text-lg font-semibold">{g.name}</span>
                  <span className={cn("text-sm", n < g.minSelect ? "font-semibold text-destructive" : "text-muted-foreground")}>{rule}</span>
                </legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {g.modifiers.map((m) => {
                    const on = (picked[g.id] ?? []).includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role={g.maxSelect === 1 ? "radio" : "checkbox"}
                        aria-checked={on}
                        onClick={() => toggle(g.id, m.id, g.maxSelect)}
                        className={cn(
                          "flex min-h-14 cursor-pointer items-center justify-between gap-2 rounded-lg border-2 px-3 py-2 text-left",
                          on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted",
                        )}
                      >
                        <span className="font-semibold">{m.name}</span>
                        <span className="flex items-center gap-1 text-sm tabular">
                          {Number(m.priceDelta) ? `+${formatPeso(m.priceDelta)}` : null}
                          {on ? <Check className="size-4" aria-hidden /> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}
          <Button variant="charge" size="lg" disabled={invalid.length > 0} onClick={() => onAdd(chosen)}>
            Add · <span className="tabular">{formatPeso(unit.toFixed(2))}</span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
