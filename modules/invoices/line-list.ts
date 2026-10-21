import { Prisma } from "@/lib/generated/prisma/client";
import type { FilterDef } from "@/components/data-table/filter-types";
import type { Sort } from "@/lib/list-params";
import { searchInvoiceLines } from "./line-search";
import type { InvoiceDetailLine } from "./service";

// ---------------------------------------------------------------------------
// The products tab of an invoice, as a list: search, brand/car filters, sort
// and totals. An invoice's lines are already loaded with the document, so all
// of it runs in memory — the same functions serve the page and its export.
// ---------------------------------------------------------------------------

export const INVOICE_LINE_SORTABLE = [
  "ref",
  "product",
  "oemNumber",
  "alternativeNumber",
  "qty",
  "price",
  "discount",
  "total",
] as const;

const ZERO = new Prisma.Decimal(0);

const brandOf = (l: InvoiceDetailLine) => l.product?.manufacturer?.name ?? null;
const carOf = (l: InvoiceDetailLine) => l.product?.carName?.trim() || null;

/** One option per distinct value, sorted — the label is the value in both languages. */
function optionsOf(lines: InvoiceDetailLine[], pick: (l: InvoiceDetailLine) => string | null) {
  const values = [...new Set(lines.map(pick).filter((v): v is string => !!v))].sort((a, b) =>
    a.localeCompare(b),
  );
  return values.map((value) => ({ value, label: { en: value, ar: value } }));
}

/** Brand and car filters, offering only what is actually on this invoice. */
export function invoiceLineFilters(lines: InvoiceDetailLine[]): FilterDef[] {
  return [
    {
      id: "brand",
      type: "multi-select",
      label: { en: "Brand", ar: "الشركة" },
      options: optionsOf(lines, brandOf),
    },
    {
      id: "car",
      type: "multi-select",
      label: { en: "Car", ar: "السيارة" },
      options: optionsOf(lines, carOf),
    },
  ];
}

export function filterInvoiceLines(
  lines: InvoiceDetailLine[],
  { q, brand, car }: { q: string; brand: string[]; car: string[] },
): InvoiceDetailLine[] {
  return searchInvoiceLines(lines, q).filter(
    (l) =>
      (brand.length === 0 || brand.includes(brandOf(l) ?? "")) &&
      (car.length === 0 || car.includes(carOf(l) ?? "")),
  );
}

// Sort keys for both line tables. The purchase table names some columns
// differently (`altNumber`, `oem`, `cost`…); the multiplied-cost columns sort
// like their plain twins, since the landed multiplier is the same for every line.
const SORT_VALUE: Record<string, (l: InvoiceDetailLine) => string | number> = {
  ref: (l) => l.product?.ref ?? "",
  product: (l) => l.description,
  oemNumber: (l) => l.product?.oemNumber ?? "",
  oem: (l) => l.product?.oemNumber ?? "",
  alternativeNumber: (l) => l.product?.alternativeNumber ?? "",
  altNumber: (l) => l.product?.alternativeNumber ?? "",
  manufacturer: (l) => l.product?.manufacturer?.name ?? "",
  car: (l) => l.product?.carName ?? "",
  qty: (l) => Number(l.quantity),
  price: (l) => Number(l.unitPrice),
  discount: (l) => Number(l.discountPct),
  total: (l) => Number(l.lineTotal),
  cost: (l) => (Number(l.quantity) ? Number(l.lineSubtotal) / Number(l.quantity) : 0),
  costMult: (l) => (Number(l.quantity) ? Number(l.lineSubtotal) / Number(l.quantity) : 0),
  totalCost: (l) => Number(l.lineSubtotal),
  totalCostMult: (l) => Number(l.lineSubtotal),
};

export const PURCHASE_LINE_SORTABLE = [
  "ref",
  "product",
  "altNumber",
  "oem",
  "manufacturer",
  "car",
  "qty",
  "cost",
  "totalCost",
  "costMult",
  "totalCostMult",
] as const;

/** Invoice order when unsorted — the order the lines were written in. */
export function sortInvoiceLines(lines: InvoiceDetailLine[], sort: Sort | null): InvoiceDetailLine[] {
  const value = sort ? SORT_VALUE[sort.field] : undefined;
  if (!sort || !value) return lines;
  const dir = sort.dir === "desc" ? -1 : 1;
  return [...lines].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    return dir * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y)));
  });
}

/** Quantity and amount over the lines shown — the filtered set, not one page of it. */
export function invoiceLineTotals(lines: InvoiceDetailLine[]) {
  return {
    qty: lines.reduce((sum, l) => sum.plus(l.quantity), ZERO),
    total: lines.reduce((sum, l) => sum.plus(l.lineTotal), ZERO),
    /** Net of tax — the purchase table's cost columns. */
    subtotal: lines.reduce((sum, l) => sum.plus(l.lineSubtotal), ZERO),
  };
}
