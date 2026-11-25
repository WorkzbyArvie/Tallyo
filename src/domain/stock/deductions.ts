import { Dec, ZERO, d, type DecimalInput } from "../money/decimal";

/**
 * Expand sold lines into base-unit stock deltas (pure).
 *  - Non-recipe tracked product  -> SALE  of the product itself.
 *  - Recipe product (RECIPES_BOM enabled) -> RECIPE_DEDUCTION per ingredient, converted to the
 *    ingredient's base unit via UomConversion.
 *  - Modifier with stockProduct  -> RECIPE_DEDUCTION of that product (modifier qty is in the
 *    stock product's base unit, per 1 parent unit).
 * Deltas for the same product are merged so each StockLevel row is locked/updated once.
 */
export interface ProductStockInfo {
  id: string;
  trackStock: boolean;
  isRecipe: boolean;
  baseUnitId: string;
  recipe: { ingredientId: string; unitId: string; quantity: DecimalInput }[];
}

export interface SoldLine {
  lineId: string;
  productId: string | null;
  quantity: DecimalInput;
  modifiers: { stockProductId: string | null; stockQuantity: DecimalInput | null }[];
}

export interface Conversion {
  fromUnitId: string;
  toUnitId: string;
  factor: DecimalInput;
}

export type DeductionType = "SALE" | "RECIPE_DEDUCTION";

export interface StockDelta {
  productId: string;
  movementType: DeductionType;
  quantity: Dec; // positive amount to remove, base unit
  orderLineId: string;
}

export class StockConfigError extends Error {
  override name = "StockConfigError";
}

export function convert(qty: Dec, fromUnitId: string, toUnitId: string, conversions: readonly Conversion[]): Dec {
  if (fromUnitId === toUnitId) return qty;
  const direct = conversions.find((c) => c.fromUnitId === fromUnitId && c.toUnitId === toUnitId);
  if (direct) return qty.times(d(direct.factor));
  const inverse = conversions.find((c) => c.fromUnitId === toUnitId && c.toUnitId === fromUnitId);
  if (inverse) {
    const f = d(inverse.factor);
    if (f.isZero()) throw new StockConfigError("Zero conversion factor");
    return qty.div(f);
  }
  throw new StockConfigError(`No unit conversion from ${fromUnitId} to ${toUnitId}`);
}

export function expandDeductions(
  lines: readonly SoldLine[],
  products: ReadonlyMap<string, ProductStockInfo>,
  conversions: readonly Conversion[],
  opts: { inventoryEnabled: boolean; recipesEnabled: boolean },
): StockDelta[] {
  if (!opts.inventoryEnabled) return [];
  const out: StockDelta[] = [];

  const push = (productId: string, movementType: DeductionType, quantity: Dec, orderLineId: string) => {
    const p = products.get(productId);
    if (!p) throw new StockConfigError(`Unknown product ${productId}`);
    if (!p.trackStock || quantity.isZero()) return;
    out.push({ productId, movementType, quantity, orderLineId });
  };

  for (const line of lines) {
    if (!line.productId) continue;
    const product = products.get(line.productId);
    if (!product) throw new StockConfigError(`Unknown product ${line.productId}`);
    const qty = d(line.quantity);

    if (product.isRecipe && opts.recipesEnabled) {
      for (const c of product.recipe) {
        const ingredient = products.get(c.ingredientId);
        if (!ingredient) throw new StockConfigError(`Unknown ingredient ${c.ingredientId}`);
        const perUnit = convert(d(c.quantity), c.unitId, ingredient.baseUnitId, conversions);
        push(c.ingredientId, "RECIPE_DEDUCTION", perUnit.times(qty), line.lineId);
      }
    } else {
      push(product.id, "SALE", qty, line.lineId);
    }

    if (opts.recipesEnabled) {
      for (const m of line.modifiers) {
        if (m.stockProductId && m.stockQuantity !== null) {
          push(m.stockProductId, "RECIPE_DEDUCTION", d(m.stockQuantity).times(qty), line.lineId);
        }
      }
    }
  }
  return out;
}

/** Merge to one total per product (for locking), keeping per-line detail separately. */
export function totalsByProduct(deltas: readonly StockDelta[]): Map<string, Dec> {
  const m = new Map<string, Dec>();
  for (const x of deltas) m.set(x.productId, (m.get(x.productId) ?? ZERO).plus(x.quantity));
  return m;
}
