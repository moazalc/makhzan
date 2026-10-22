import type { Locale } from "@/lib/i18n/config";

/** A product's own markings, as a print line carries them (all optional). */
export type LineMarkings = {
  alternativeNumber?: string | null;
  oemNumber?: string | null;
  manufacturer?: string | null;
  manufacturerEn?: string | null;
};

/**
 * The brand as this document's language names it. An English sheet falls back
 * to the Arabic name; the reverse would be a column of transliterations.
 */
export function brandOf(line: LineMarkings, locale: Locale): string | null {
  return (locale === "en" ? (line.manufacturerEn ?? line.manufacturer) : line.manufacturer) ?? null;
}

/** The marking columns at least one line has data for. */
function markingColumns(lines: LineMarkings[]): string[] {
  return [
    ...(lines.some((l) => l.alternativeNumber) ? ["alternativeNumber"] : []),
    ...(lines.some((l) => l.oemNumber) ? ["oemNumber"] : []),
    ...(lines.some((l) => l.manufacturer) ? ["manufacturer"] : []),
  ];
}

/**
 * The money-line columns a document actually has data for, so the print screen
 * never offers a column that would print empty: no tax column when no line is
 * taxed, no code column when every line is free text. Shared by invoices and
 * orders, whose lines carry the same figures.
 */
export function invoiceColumns(
  lines: ({ productRef?: string | null; discountPct: unknown; taxRate: unknown } & LineMarkings)[],
): string[] {
  const n = (v: unknown) => Number(String(v));
  return [
    "idx",
    ...(lines.some((l) => l.productRef) ? ["code"] : []),
    "description",
    ...markingColumns(lines),
    "qty",
    "unitPrice",
    ...(lines.some((l) => n(l.discountPct) > 0) ? ["discount"] : []),
    ...(lines.some((l) => n(l.taxRate) > 0) ? ["tax"] : []),
    "amount",
  ];
}

/** The same, for a delivery note or a goods receipt. */
export function stockColumns(lines: LineMarkings[]): string[] {
  return ["idx", "code", "description", ...markingColumns(lines), "warehouse", "qty"];
}
