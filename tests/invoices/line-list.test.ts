import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import {
  filterInvoiceLines,
  invoiceLineFilters,
  invoiceLineTotals,
  sortInvoiceLines,
} from "@/modules/invoices/line-list";
import type { InvoiceDetailLine } from "@/modules/invoices/service";

// The products tab of an invoice: lines are already loaded, so search,
// filters, sort and totals all run in memory over them.

const d = (v: string | number) => new Prisma.Decimal(v);

function line(
  id: string,
  over: { brand?: string; car?: string; oem?: string; qty?: number; total?: number; desc?: string } = {},
): InvoiceDetailLine {
  return {
    id,
    description: over.desc ?? id,
    productId: `p-${id}`,
    quantity: d(over.qty ?? 1),
    unitPrice: d(10),
    discountPct: d(0),
    taxRate: d(0),
    lineSubtotal: d(over.total ?? 10),
    lineTax: d(0),
    lineTotal: d(over.total ?? 10),
    product: {
      id: `p-${id}`,
      ref: id.toUpperCase(),
      alternativeNumber: null,
      oemNumber: over.oem ?? null,
      carName: over.car ?? null,
      manufacturer: over.brand ? { name: over.brand } : null,
    },
  } as unknown as InvoiceDetailLine;
}

const lines = [
  line("a", { brand: "Mopar", car: "RAM 1500", qty: 2, total: 200, oem: "68262531AH" }),
  line("b", { brand: "Depo", car: "RAM 1500", qty: 1, total: 50 }),
  line("c", { brand: "Mopar", car: "TRX", qty: 4, total: 400 }),
];

describe("invoice products tab", () => {
  it("offers only the brands and cars that are on this invoice", () => {
    const [brand, car] = invoiceLineFilters(lines);
    expect(brand.type === "multi-select" && brand.options.map((o) => o.value)).toEqual(["Depo", "Mopar"]);
    expect(car.type === "multi-select" && car.options.map((o) => o.value)).toEqual(["RAM 1500", "TRX"]);
  });

  it("filters by brand and car together, and by search", () => {
    expect(filterInvoiceLines(lines, { q: "", brand: ["Mopar"], car: [] }).map((l) => l.id)).toEqual(["a", "c"]);
    expect(filterInvoiceLines(lines, { q: "", brand: ["Mopar"], car: ["TRX"] }).map((l) => l.id)).toEqual(["c"]);
    expect(filterInvoiceLines(lines, { q: "68262531", brand: [], car: [] }).map((l) => l.id)).toEqual(["a"]);
  });

  it("sorts by a column, numbers as numbers", () => {
    expect(sortInvoiceLines(lines, { field: "total", dir: "desc" }).map((l) => l.id)).toEqual(["c", "a", "b"]);
    expect(sortInvoiceLines(lines, { field: "qty", dir: "asc" }).map((l) => l.id)).toEqual(["b", "a", "c"]);
    expect(sortInvoiceLines(lines, null).map((l) => l.id)).toEqual(["a", "b", "c"]);
  });

  it("totals quantity and amount over the filtered lines", () => {
    const filtered = filterInvoiceLines(lines, { q: "", brand: ["Mopar"], car: [] });
    const totals = invoiceLineTotals(filtered);
    expect(totals.qty.toString()).toBe("6");
    expect(totals.total.toString()).toBe("600");
  });
});
