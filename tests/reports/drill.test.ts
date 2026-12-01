import { describe, expect, it } from "vitest";
import { drillDateRange, parseReportParams } from "@/modules/reports/engine";
import type { ReportSettings } from "@/modules/reports/engine";
import { CATALOGUE } from "@/modules/reports/catalogue";

// ---------------------------------------------------------------------------
// Drill-down from a report row into the invoice list.
//
// The list speaks local yyyy-mm-dd dates; the report speaks UTC instants at
// LOCAL midnights. Converting one into the other by reading the UTC date is
// how Tripoli's October drilled into a list starting 30 September.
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

const paramsFor = (query: string) =>
  parseReportParams(report, new URLSearchParams(query), SETTINGS, NOW);

const drill = (query: string, id: string) => {
  const href = report.drillTo!({ id, label: id } as never, paramsFor(query) as never)!;
  return Object.fromEntries(new URL(href, "http://x").searchParams);
};

describe("report drill-down dates", () => {
  it("names the local dates of the window, not the UTC ones", () => {
    expect(drillDateRange(paramsFor("period=this-month") as never)).toEqual({
      dateFrom: "2026-10-01",
      dateTo: "2026-10-31",
    });
    expect(drillDateRange(paramsFor("period=today") as never)).toEqual({
      dateFrom: "2026-10-15",
      dateTo: "2026-10-15",
    });
  });

  it("a day row opens that day", () => {
    expect(drill("by=day", "2026-10-07")).toMatchObject({ dateFrom: "2026-10-07", dateTo: "2026-10-07" });
  });

  it("a week row opens its seven days", () => {
    expect(drill("by=week", "2026-10-04")).toMatchObject({ dateFrom: "2026-10-04", dateTo: "2026-10-10" });
  });

  it("a week straddling the window's edge is clipped to the window", () => {
    // This month starts on a Thursday: the week of 27 Sep reaches back before it.
    expect(drill("by=week", "2026-09-27")).toMatchObject({ dateFrom: "2026-10-01", dateTo: "2026-10-03" });
  });

  it("a month row opens the whole month", () => {
    expect(drill("by=month&period=this-year", "2026-02")).toMatchObject({
      dateFrom: "2026-02-01",
      dateTo: "2026-02-28",
    });
  });

  it("the totals row of a time grouping drills nowhere", () => {
    for (const by of ["day", "week", "month"]) {
      expect(report.drillTo!({ id: "__total__", label: "" } as never, paramsFor(`by=${by}`) as never)).toBeNull();
    }
  });

  it("a customer row still filters by customer over the window", () => {
    expect(drill("by=party", "cust1")).toEqual({
      dateFrom: "2026-10-01",
      dateTo: "2026-10-31",
      customerId: "cust1",
    });
  });
});
