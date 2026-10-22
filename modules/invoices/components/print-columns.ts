/**
 * The money-line columns a document actually has data for, so the print screen
 * never offers a column that would print empty: no tax column when no line is
 * taxed, no code column when every line is free text. Shared by invoices and
 * orders, whose lines carry the same figures.
 */
export function invoiceColumns(
  lines: { productRef?: string | null; discountPct: unknown; taxRate: unknown }[],
): string[] {
  const n = (v: unknown) => Number(String(v));
  return [
    "idx",
    ...(lines.some((l) => l.productRef) ? ["code"] : []),
    "description",
    "qty",
    "unitPrice",
    ...(lines.some((l) => n(l.discountPct) > 0) ? ["discount"] : []),
    ...(lines.some((l) => n(l.taxRate) > 0) ? ["tax"] : []),
    "amount",
  ];
}
