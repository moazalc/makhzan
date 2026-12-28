import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { invoiceColumns } from "@/modules/invoices/invoice-columns";
import type { DateContext } from "@/components/data-table/types";

// ---------------------------------------------------------------------------
// The calendar reaches a list cell through `CellContext`, the same way `locale`
// does. That is the whole reason it is on the context rather than a prop: 30-odd
// column files render dates, and threading a parameter through each of them is
// the change this design exists to avoid.
//
// The EXPORT path deliberately does not follow the preference — a column's
// `exportValue` hands back a real `Date` so the spreadsheet holds a date Excel
// can sum and filter, not a string in whatever calendar the clerk prefers.
// ---------------------------------------------------------------------------

const D = new Date(Date.UTC(2026, 8, 1, 12, 0));

const row = {
  id: "inv-1",
  ref: "INV-0001",
  number: "INV-0001",
  type: "INVOICE",
  date: D,
} as unknown as Parameters<(typeof invoiceColumns)[number]["cell"]>[0];

const dateColumn = invoiceColumns.find((c) => c.id === "date")!;

const render = (ctx: DateContext) =>
  renderToStaticMarkup(<>{dateColumn.cell(row, { ...ctx, mainCurrency: "USD", perMain: {} })}</>);

describe("a date column follows the viewer's calendar", () => {
  it("renders Gregorian by default", () => {
    expect(render({ locale: "en", calendar: "gregorian" })).toContain("Sep 1, 2026");
  });

  it("renders Hijri when that is the preference, Gregorian on hover", () => {
    const html = render({ locale: "ar", calendar: "hijri" });
    // The Hijri date is what is READ; the Gregorian one is the hover, which is
    // how a row stays matchable against a bank statement.
    expect(html).toMatch(/>[^<]*ربيع الأول[^<]*</);
    expect(html).toMatch(/title="[^"]*2026[^"]*"/);
  });

  it("stays on one calendar's width in dual mode, with the other on hover", () => {
    const html = render({ locale: "en", calendar: "dual" });
    expect(html).toContain("Sep 1, 2026");
    expect(html).not.toContain("—");
    expect(html).toContain("Rab. I 19, 1448 AH");
    expect(html).toMatch(/title="[^"]*1448[^"]*"/);
  });

  it("exports a real Date regardless of the calendar, so Excel keeps it a date", () => {
    expect(dateColumn.exportValue?.(row, { locale: "ar", calendar: "hijri" })).toBeInstanceOf(Date);
  });
});
