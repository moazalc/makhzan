import { Prisma } from "@/lib/generated/prisma/client";
import type { FilterDef } from "@/components/data-table/filter-types";
import type { Sort } from "@/lib/list-params";
import { searchInvoiceLines, type SearchableLine } from "./line-search";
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

const brandOf = (l: SearchableLine) => l.product?.manufacturer?.name ?? null;
const carOf = (l: SearchableLine) => l.product?.carName?.trim() || null;

/** One option per distinct value, sorted — the label is the value in both languages. */
function optionsOf(lines: SearchableLine[], pick: (l: SearchableLine) => string | null) {
  const values = [...new Set(lines.map(pick).filter((v): v is string => !!v))].sort((a, b) =>
    a.localeCompare(b),
  );
  return values.map((value) => ({ value, label: { en: value, ar: value } }));
}

/** Brand and car filters, offering only what is actually on this invoice. */
export function invoiceLineFilters(lines: SearchableLine[]): FilterDef[] {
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

export function filterInvoiceLines<L extends SearchableLine>(
  lines: L[],
  { q, brand, car }: { q: string; brand: string[]; car: string[] },
): L[] {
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
  return sortLines(lines, sort, SORT_VALUE);
}

/** Sort any line list by a column, numbers as numbers; unsorted keeps written order. */
export function sortLines<L>(
  lines: L[],
  sort: Sort | null,
  values: Record<string, (l: L) => string | number>,
): L[] {
  const value = sort ? values[sort.field] : undefined;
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

// --- Order lines (sale and purchase orders) ------------------------------------

type OrderLineLike = SearchableLine & {
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  discountPct: Prisma.Decimal;
  taxRate: Prisma.Decimal;
};

export const ORDER_LINE_SORTABLE = [
  "ref",
  "product",
  "oemNumber",
  "alternativeNumber",
  "qty",
  "price",
  "discount",
  "total",
] as const;

/** An order line's total — the same maths as `orderLineTotal` in the columns. */
export function orderLineAmount(l: OrderLineLike, docDiscountPct: number): number {
  return (
    Number(l.quantity) *
    Number(l.unitPrice) *
    (1 - Number(l.discountPct) / 100) *
    (1 - docDiscountPct / 100) *
    (1 + Number(l.taxRate) / 100)
  );
}

export function sortOrderLines<L extends OrderLineLike>(lines: L[], sort: Sort | null, docDiscountPct: number): L[] {
  return sortLines<L>(lines, sort, {
    ref: (l) => l.product?.ref ?? "",
    product: (l) => l.description,
    oemNumber: (l) => l.product?.oemNumber ?? "",
    alternativeNumber: (l) => l.product?.alternativeNumber ?? "",
    qty: (l) => Number(l.quantity),
    price: (l) => Number(l.unitPrice),
    discount: (l) => Number(l.discountPct),
    total: (l) => orderLineAmount(l, docDiscountPct),
  });
}

/** Quantity and amount over the order lines shown. */
export function orderLineTotals(lines: OrderLineLike[], docDiscountPct: number) {
  return {
    qty: lines.reduce((sum, l) => sum.plus(l.quantity), ZERO),
    total: lines.reduce((sum, l) => sum + orderLineAmount(l, docDiscountPct), 0),
  };
}
