import { describe, expect, it } from "vitest";
import { parseReportParams, reportQuery, type ReportSettings } from "@/modules/reports/engine";
import { CATALOGUE } from "@/modules/reports/catalogue";
import { resolveGrain } from "@/modules/reports/time-grain";
import { sortReportRows } from "@/modules/reports/table";
import { summarizeSalesMargin } from "@/modules/invoices/sales-margin-summary";
import type { Column } from "@/components/data-table/types";
import type { SalesMarginRow } from "@/modules/invoices/reports";

// ---------------------------------------------------------------------------
// The report page's table and its "Over time" view, without a database.
// ---------------------------------------------------------------------------

const SETTINGS: ReportSettings = {
  fiscalYearStartMonth: 1,
  timezone: "Africa/Tripoli",
  weekStartDay: 0,
  baseCurrency: "LYD",
  measureCurrency: "USD",
};
const NOW = new Date("2026-10-15T09:00:00.000Z");
const report = CATALOGUE["sales-margin"];
const parse = (query: string) => parseReportParams(report, new URLSearchParams(query), SETTINGS, NOW);

describe("Over time", () => {
  it("auto picks day for a month, week for a quarter, month for a year", () => {
    const grain = (period: string) => {
      const p = parse(`period=${period}`);
      return resolveGrain("auto", p.period);
    };
    expect(grain("today")).toBe("day");
    expect(grain("this-week")).toBe("day");
    expect(grain("this-month")).toBe("day");
    expect(grain("this-quarter")).toBe("week");
    expect(grain("this-year")).toBe("month");
    expect(grain("last-12-months")).toBe("month");
  });

  it("a chosen grain stands whatever the period", () => {
    expect(resolveGrain("month", parse("period=today").period)).toBe("month");
  });

  it("old links to by=day / by=week / by=month open the Over time tab at that grain", () => {
    for (const grain of ["day", "week", "month"] as const) {
      const p = parse(`by=${grain}`);
      expect(p.dimension?.key).toBe("time");
      expect(p.extra.grain).toBe(grain);
    }
  });

  it("keeps the grain and the search box in the canonical query", () => {
    const p = parse("by=time&grain=week&q=bosch");
    expect(reportQuery(report, p).toString()).toBe("by=time&grain=week&q=bosch");
  });
});

describe("the report table", () => {
  const row = (id: string, revenue: string, cogs: string | null): SalesMarginRow => ({
    id,
    label: id,
    revenueBase: revenue,
    cogsBase: cogs,
    marginBase: cogs === null ? null : String(Number(revenue) - Number(cogs)),
    marginPct: null,
    costedRevenueBase: cogs === null ? "0" : revenue,
    revenueMain: revenue,
    cogsMain: cogs,
    marginMain: cogs === null ? null : String(Number(revenue) - Number(cogs)),
    marginPctMain: null,
    costedRevenueMain: cogs === null ? "0" : revenue,
    quantity: "1",
    documents: 1,
    uncostedLines: cogs === null ? 1 : 0,
  });
  const columns: Column<SalesMarginRow>[] = [
    { id: "label", header: { en: "", ar: "" }, cell: (r) => r.label, exportValue: (r) => r.label },
    {
      id: "revenueBase",
      header: { en: "", ar: "" },
      cell: (r) => r.revenueBase,
      exportValue: (r) => Number(r.revenueBase),
    },
    {
      id: "cogsBase",
      header: { en: "", ar: "" },
      cell: (r) => r.cogsBase,
      exportValue: (r) => (r.cogsBase === null ? null : Number(r.cogsBase)),
    },
  ];
  const rows = [row("b", "900", "100"), row("a", "1000", null), row("c", "50", "10")];

  it("sorts numbers as numbers, either way", () => {
    expect(sortReportRows(rows, columns, { field: "revenueBase", dir: "asc" }).map((r) => r.id)).toEqual(["c", "b", "a"]);
    expect(sortReportRows(rows, columns, { field: "revenueBase", dir: "desc" }).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("keeps an unknown cost at the bottom in both directions", () => {
    expect(sortReportRows(rows, columns, { field: "cogsBase", dir: "asc" }).map((r) => r.id)).toEqual(["c", "b", "a"]);
    expect(sortReportRows(rows, columns, { field: "cogsBase", dir: "desc" }).map((r) => r.id)).toEqual(["b", "c", "a"]);
  });

  it("unsorted keeps the report's own order", () => {
    expect(sortReportRows(rows, columns, null)).toBe(rows);
  });

  it("totals a subset by the report's own rule: margin on the costed part only", () => {
    const t = summarizeSalesMargin(rows)!;
    expect(t.revenueBase).toBe("1950");
    expect(t.cogsBase).toBe("110");
    expect(t.costedRevenueBase).toBe("950");
    expect(t.marginBase).toBe("840");
    expect(t.marginPct).toBe("88.42");
    expect(t.revenueMain).toBe("1950");
    expect(t.marginMain).toBe("840");
    expect(t.marginPctMain).toBe("88.42");
    expect(summarizeSalesMargin([])).toBeNull();
  });
});
