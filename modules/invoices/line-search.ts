/** What a line needs for search and the brand/car filters — invoice and order lines alike. */
export type SearchableLine = {
  description: string;
  product: {
    ref: string;
    alternativeNumber: string | null;
    oemNumber?: string | null;
    carName?: string | null;
    manufacturer?: { name: string } | null;
  } | null;
};

// In-memory search over an invoice's already-loaded lines, so the detail page's
// product table gets the same "search by name / ref / OEM…" box as the catalog
// without a second query — the lines (and their stitched product identity) are
// already in hand. Matches the frozen line description plus the product's ref,
// alternative number, OEM number, car and manufacturer, case-insensitively.
export function searchInvoiceLines<L extends SearchableLine>(lines: L[], q: string): L[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return lines;
  return lines.filter((l) => {
    const haystack = [
      l.description,
      l.product?.ref,
      l.product?.alternativeNumber,
      l.product?.oemNumber,
      l.product?.carName,
      l.product?.manufacturer?.name,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}
