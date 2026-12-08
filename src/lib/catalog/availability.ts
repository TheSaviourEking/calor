/**
 * Can this product be bought right now? The one rule shared by the product page and its
 * structured data (spec 10.3), matching what checkout applies to every line the site sends:
 * digital products are always available; anything else needs the offered variant in stock.
 */
export function isPurchasable(
  product: { isDigital: boolean },
  variant: { stock: number } | null | undefined,
): boolean {
  if (product.isDigital) return true
  return !!variant && variant.stock > 0
}
