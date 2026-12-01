import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CustomRange, ParameterBar, periodGroups } from "@/components/reports/parameter-bar";
import { ReportTabs } from "@/components/reports/report-tabs";
import { CoverageNote } from "@/components/reports/coverage-note";
import { UnmeasuredNote } from "@/components/reports/unmeasured-note";
import { comparisonColumns } from "@/components/reports/comparison-columns";
import { chartDataFor } from "@/modules/reports/chart-data";
import { ReportDocument } from "@/components/reports/report-document";
import { BeforeAfterView } from "@/components/reports/before-after-view";
import type { BeforeAfter } from "@/modules/reports/before-after";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getReportMeta } from "@/modules/reports/catalogue";
import { parseReportParams, type ReportSettings } from "@/modules/reports/engine";
import { salesMarginColumns } from "@/modules/invoices/sales-margin-columns";
import type { SalesMarginExtra, SalesMarginRow } from "@/modules/invoices/reports";
import type { ReportParams } from "@/modules/reports/types";

// ---------------------------------------------------------------------------
// The reports UI, as MARKUP.
//
// These components are pure functions of their props, so no database is needed
// — and the two claims worth pinning are both invisible to a service test:
//
//   1. Every control in the parameter bar is a LINK carrying the whole state.
//      That is what makes a report bookmarkable, what makes the back button
//      step through the reader's own exploration, and what makes "save this
//      view" a name plus an address. The day one of them becomes a client-side
//      control, the URL stops being the single source of truth and the export
//      quietly stops matching the screen.
//
//   2. A blank margin renders as a dash, never as a zero. A zero here is a 100%
//      margin on goods whose cost was simply never recorded.
// ---------------------------------------------------------------------------

const SETTINGS: ReportSettings = {
  fiscalYearStartMonth: 1,
  timezone: "Africa/Tripoli",
  weekStartDay: 0,
  baseCurrency: "LYD",
  measureCurrency: "USD",
};
const NOW = new Date("2026-09-15T09:00:00.000Z");

const report = getReportMeta("sales-margin")!;

const paramsFor = (query: string) =>
  parseReportParams(report, new URLSearchParams(query), SETTINGS, NOW);

const render = async (node: Promise<React.ReactNode> | React.ReactNode) =>
  renderToStaticMarkup((await node) as React.ReactElement);

describe("the parameter bar", () => {
  const groups = async (query: string) =>
    periodGroups(
      report,
      paramsFor(query) as ReportParams<Record<string, unknown>>,
      (await getDictionary("en")).reports.period,
    );

  it("offers every period preset as a link that carries the state", async () => {
    const hrefs = (await groups("by=product")).flatMap((g) => g.items.map((i) => i.href));

    // Switching period keeps the view the reader chose. Losing it is the
    // classic parameter-bar bug: every control resets every other control.
    expect(hrefs).toContain("/reports/sales-margin?period=last-month&by=product");
    expect(hrefs).toContain("/reports/sales-margin?period=today&by=product");
    expect(hrefs).toContain("/reports/sales-margin?period=this-week&by=product");
    // this-month is the default, so it is a bare link rather than one carrying
    // a redundant parameter.
    expect(hrefs).toContain("/reports/sales-margin?by=product");
  });

  it("groups the presets into days, weeks, and months & years", async () => {
    const g = await groups("");
    expect(g.map((group) => group.label)).toEqual(["Days", "Weeks", "Months & years"]);
    expect(g.flatMap((group) => group.items).filter((i) => i.active).map((i) => i.label)).toEqual([
      "This month",
    ]);
  });

  it("marks the active choice for a screen reader, not only with a colour", async () => {
    const html = await render(
      ParameterBar({
        report,
        locale: "en",
        params: paramsFor("direction=purchase") as ReportParams<Record<string, unknown>>,
      }),
    );
    expect(html).toMatch(/aria-current="true"[^>]*>Purchases</);
  });

  it("offers every view the report declares, as tabs", async () => {
    const html = renderToStaticMarkup(
      ReportTabs({
        report,
        locale: "en",
        params: paramsFor("by=party") as ReportParams<Record<string, unknown>>,
      }),
    );
    for (const dimension of report.dimensions ?? []) {
      expect(html).toContain(`by=${dimension.key}`);
    }
    expect(html).toMatch(/aria-current="page"[^>]*>Customers</);
  });

  it("names the party tab for the side it is on", () => {
    const html = renderToStaticMarkup(
      ReportTabs({
        report,
        locale: "en",
        params: paramsFor("direction=purchase") as ReportParams<Record<string, unknown>>,
      }),
    );
    expect(html).toContain(">Vendors<");
  });

  it("carries the other parameters through the custom-range form", async () => {
    // Applying a date range must not silently reset the view or the
    // comparison the reader had set.
    const html = renderToStaticMarkup(
      CustomRange({
        report,
        params: paramsFor("by=product&compare=previous-year") as ReportParams<Record<string, unknown>>,
        t: (await getDictionary("en")).reports.period,
      }),
    );
    expect(html).toContain('<input type="hidden" name="by" value="product"/>');
    expect(html).toContain('<input type="hidden" name="compare" value="previous-year"/>');
  });

  it("shows the custom range's INCLUSIVE end date in the field", async () => {
    // The stored bound is exclusive. Showing 1 April for a March report is how
    // a reader concludes the report double-counts its own boundary.
    const html = renderToStaticMarkup(
      CustomRange({
        report,
        params: paramsFor("period=custom&from=2026-03-01&to=2026-03-31") as ReportParams<Record<string, unknown>>,
        t: (await getDictionary("en")).reports.period,
      }),
    );
    expect(html).toContain('value="2026-03-31"');
    expect(html).not.toContain('value="2026-04-01"');
  });
});

describe("the coverage note", () => {
  it("says how much of the margin is actually computed", async () => {
    const html = await render(CoverageNote({ locale: "en", coverage: { costed: 412, uncosted: 19 } }));
    expect(html).toContain("412");
    expect(html).toContain("431");
    expect(html).toContain("19");
  });

  it("says something different when nothing is costed at all", async () => {
    // "0 of 431" with no explanation reads as a broken report rather than as a
    // period that predates cost recording.
    const html = await render(CoverageNote({ locale: "en", coverage: { costed: 0, uncosted: 431 } }));
    expect(html).not.toContain("0 of");
    expect(html.length).toBeGreaterThan(0);
  });

  it("renders nothing when every line is costed", async () => {
    const html = await render(CoverageNote({ locale: "en", coverage: { costed: 431, uncosted: 0 } }));
    expect(html).toBe("");
  });

  it("renders nothing for a report that has no cost to speak of", async () => {
    const html = await render(CoverageNote({ locale: "en", coverage: undefined }));
    expect(html).toBe("");
  });
});

describe("the unmeasured note", () => {
  it("says how many documents have no dollar rate", async () => {
    const html = await render(UnmeasuredNote({ locale: "en", unmeasured: 3 }));
    expect(html).toContain("3 document(s) have no dollar rate");
  });

  it("renders nothing when every document is measured", async () => {
    expect(await render(UnmeasuredNote({ locale: "en", unmeasured: 0 }))).toBe("");
    expect(await render(UnmeasuredNote({ locale: "en", unmeasured: undefined }))).toBe("");
  });
});

describe("chartDataFor", () => {
  const row = (id: string, revenue: string, margin: string | null): SalesMarginRow => ({
    id,
    label: id,
    revenueBase: revenue,
    costedRevenueBase: revenue,
    cogsBase: margin === null ? null : "1",
    marginBase: margin,
    marginPct: null,
    revenueUsd: revenue,
    costedRevenueUsd: revenue,
    cogsUsd: margin === null ? null : "1",
    marginUsd: margin,
    marginPctUsd: null,
    quantity: "1",
    documents: 1,
    uncostedLines: 0,
  });

  const params = () => paramsFor("by=party") as ReportParams<Record<string, unknown>>;

  it("takes its shape from the dimension, never from the reader", () => {
    // party is a ranking (grouped bar); month is a series (line); brand is a
    // small bounded set (pie). Offering a chart-type dropdown instead is how
    // "profit by 200 customers as a pie" gets made.
    expect(chartDataFor(report, paramsFor("by=party") as never, []).kind).toBe("grouped-bar");
    expect(chartDataFor(report, paramsFor("by=month") as never, []).kind).toBe("line");
    expect(chartDataFor(report, paramsFor("by=manufacturer") as never, []).kind).toBe("pie");
  });

  it("plots one point per row, with one value per declared measure", () => {
    const data = chartDataFor(report, params(), [row("a", "1000", "400")]);
    expect(data.series.map((s) => s.id)).toEqual(["revenueUsd", "marginUsd"]);
    expect(data.points[0]).toMatchObject({ id: "a", revenueUsd: 1000, marginUsd: 400 });
  });

  it("plots an unknown measure as null, so the chart shows a gap not a zero", () => {
    // A bar at the baseline claims we earned nothing. That is a different and
    // wrong statement from "we do not know what this cost".
    const data = chartDataFor(report, params(), [row("a", "1000", null)]);
    expect(data.points[0].marginUsd).toBeNull();
    expect(data.points[0].revenueUsd).toBe(1000);
  });

  it("caps a ranking at the dimension's top-N", () => {
    // A ranking of 200 customers is a table. A chart of it is a smear.
    const rows = Array.from({ length: 25 }, (_, i) => row(`c${i}`, String(1000 - i), "1"));
    const data = chartDataFor(report, paramsFor("by=party") as never, rows);
    expect(data.points).toHaveLength(10);
    expect(data.points[0].id).toBe("c0");
  });

  it("does not cap a time series, which would silently crop the period", () => {
    const rows = Array.from({ length: 18 }, (_, i) => row(`2026-${i}`, "100", "1"));
    const data = chartDataFor(report, paramsFor("by=month") as never, rows);
    expect(data.points).toHaveLength(18);
  });
});

describe("comparison columns", () => {
  const row = (id: string, revenue: string, margin: string | null): SalesMarginRow => ({
    id,
    label: id,
    revenueBase: revenue,
    costedRevenueBase: revenue,
    cogsBase: margin === null ? null : "1",
    marginBase: margin,
    marginPct: null,
    revenueUsd: revenue,
    costedRevenueUsd: revenue,
    cogsUsd: margin === null ? null : "1",
    marginUsd: margin,
    marginPctUsd: null,
    quantity: "1",
    documents: 1,
    uncostedLines: 0,
  });

  const build = (previous: SalesMarginRow[]) =>
    comparisonColumns(
      report,
      paramsFor("by=party&compare=previous-period") as ReportParams<Record<string, unknown>>,
      previous,
    );

  const render1 = (column: ReturnType<typeof build>[number], r: SalesMarginRow) =>
    renderToStaticMarkup(<>{column.cell(r, { locale: "en", calendar: "gregorian" })}</>);

  it("adds one change column per headline measure the report declares", () => {
    const columns = build([]);
    expect(columns.map((c) => c.id)).toEqual(["revenueUsd__delta", "marginUsd__delta"]);
  });

  it("shows the change against the matching row in the previous window", () => {
    const columns = build([row("a", "800", "300")]);
    // 1000 now against 800 then.
    expect(render1(columns[0], row("a", "1000", "400"))).toContain("200");
  });

  it("marks a row that has no counterpart last period rather than showing +100%", () => {
    // A brand-new customer is not "up 100%" — there is nothing to be up from,
    // and a percentage against zero is a number with no meaning.
    const rendered = render1(build([])[0], row("new", "1000", "400"));
    expect(rendered).not.toContain("100%");
    expect(rendered).toContain("—");
  });

  it("says nothing about the change when the measure itself is unknown", () => {
    // A blank margin cannot be compared to anything. Rendering a delta here
    // would put a number next to a cell that deliberately has none.
    const columns = build([row("a", "800", "300")]);
    expect(render1(columns[1], row("a", "1000", null))).toContain("—");
  });
});

describe("sales & margin columns", () => {
  const row = (over: Partial<SalesMarginRow> = {}): SalesMarginRow => ({
    id: "p1",
    label: "Ahmed",
    revenueBase: "1000",
    costedRevenueBase: "1000",
    cogsBase: "600",
    marginBase: "400",
    marginPct: "40",
    revenueUsd: "100",
    costedRevenueUsd: "100",
    cogsUsd: "60",
    marginUsd: "40",
    marginPctUsd: "40",
    quantity: "10",
    documents: 1,
    uncostedLines: 0,
    ...over,
  });

  const cells = (params: ReportParams<SalesMarginExtra>, r: SalesMarginRow) =>
    salesMarginColumns(params, "USD").map((column) =>
      renderToStaticMarkup(<>{column.cell(r, { locale: "en", calendar: "gregorian" })}</>),
    );

  it("renders an unknown cost as a dash, never as a zero", async () => {
    const params = paramsFor("by=party") as unknown as ReportParams<SalesMarginExtra>;
    const rendered = cells(params, row({ cogsUsd: null, marginUsd: null, marginPctUsd: null }));

    // A zero here is a 100% margin on goods whose cost was never recorded —
    // the single most dangerous number this module could print.
    expect(rendered).toContain("—");
    expect(rendered.join(" ")).not.toMatch(/\b0\.00\b/);
  });

  it("renders an unknown dollar revenue as a dash, never as a zero", () => {
    const params = paramsFor("by=party") as unknown as ReportParams<SalesMarginExtra>;
    const unmeasured = row({
      revenueUsd: null,
      costedRevenueUsd: null,
      cogsUsd: null,
      marginUsd: null,
      marginPctUsd: null,
    });
    const columns = salesMarginColumns(params, "USD");
    const revenue = columns.find((c) => c.id === "revenueUsd")!;
    expect(renderToStaticMarkup(<>{revenue.cell(unmeasured, { locale: "en", calendar: "gregorian" })}</>)).toBe("—");
    expect(revenue.exportValue!(unmeasured, { locale: "en", calendar: "gregorian" })).toBeNull();
    // The chart leaves a gap rather than a bar at zero.
    const data = chartDataFor(report, paramsFor("by=party") as ReportParams<Record<string, unknown>>, [unmeasured]);
    expect(data.points[0].revenueUsd).toBeNull();
  });

  it("names the grouped column after the active dimension", async () => {
    const params = paramsFor("by=product") as unknown as ReportParams<SalesMarginExtra>;
    expect(salesMarginColumns(params, "LYD")[0].header.en).toBe("Product");
  });

  it("drops the margin columns entirely on the purchase side", async () => {
    // You do not earn margin on a supplier, so the columns are absent rather
    // than present and full of dashes.
    const params = paramsFor("by=party&direction=purchase") as unknown as ReportParams<SalesMarginExtra>;
    const ids = salesMarginColumns(params, "LYD").map((c) => c.id);
    expect(ids).not.toContain("marginUsd");
    expect(ids).not.toContain("cogsUsd");
    expect(salesMarginColumns(params, "LYD")[1].header.en).toBe("Spend");
  });

  it("opens on the by-invoice view: date and party columns, no document count", () => {
    const params = paramsFor("") as unknown as ReportParams<SalesMarginExtra>;
    expect(params.dimension?.key).toBe("invoice");
    const ids = salesMarginColumns(params, "LYD").map((c) => c.id);
    expect(ids.slice(0, 3)).toEqual(["label", "date", "party"]);
    expect(ids).not.toContain("documents");
  });

  it("names the invoice a return belongs to", () => {
    const params = paramsFor("") as unknown as ReportParams<SalesMarginExtra>;
    const ret = row({
      label: "CN-2026-0003",
      revenueBase: "-100",
      document: { date: "2026-09-10", party: "Ali", isReturn: true, credits: "INV-2026-0040" },
    });
    const [label] = cells(params, ret);
    expect(label).toContain("CN-2026-0003");
    expect(label).toContain("Return of INV-2026-0040");
    expect(salesMarginColumns(params, "LYD")[0].exportValue!(ret, { locale: "en", calendar: "gregorian" })).toBe("CN-2026-0003 → INV-2026-0040");
  });

  it("has no per-row comparison when rows are documents or dates", () => {
    for (const by of ["invoice", "day", "week", "month"]) {
      const params = paramsFor(`by=${by}&compare=previous-period`) as ReportParams<Record<string, unknown>>;
      expect(comparisonColumns(report, params, [])).toEqual([]);
    }
  });

  it("gives every column an export value, so nothing is lost in the file", async () => {
    const params = paramsFor("by=party") as unknown as ReportParams<SalesMarginExtra>;
    for (const column of salesMarginColumns(params, "LYD")) {
      expect(column.exportValue).toBeTypeOf("function");
    }
  });
});

describe("the printed report sheet", () => {
  const row = (id: string, revenue: string, margin: string | null): SalesMarginRow => ({
    id,
    label: id,
    revenueBase: revenue,
    costedRevenueBase: revenue,
    cogsBase: margin === null ? null : "600",
    marginBase: margin,
    marginPct: margin === null ? null : "40",
    revenueUsd: revenue,
    costedRevenueUsd: revenue,
    cogsUsd: margin === null ? null : "600",
    marginUsd: margin,
    marginPctUsd: margin === null ? null : "40",
    quantity: "10",
    documents: 1,
    uncostedLines: margin === null ? 1 : 0,
  });

  const sheet = async (
    over: Partial<Parameters<typeof ReportDocument>[0]["printable"]> = {},
    query = "",
  ) => {
    const params = paramsFor(query);
    const printable = {
      report: { ...report, run: async () => ({ rows: [], meta: { rowCount: 0, baseCurrency: "LYD" } }) },
      params,
      result: {
        rows: [row("a", "1000", "400")],
        totals: row("__total__", "1000", "400"),
        meta: { rowCount: 1, baseCurrency: "LYD" },
      },
      org: null,
      generatedAt: new Date("2026-09-15T09:00:00.000Z"),
      ...over,
    };
    const dict = await getDictionary("en");
    return renderToStaticMarkup(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ReportDocument({ printable: printable as any, locale: "en", calendar: "gregorian", dict }) as React.ReactElement,
    );
  };

  it("renders the rows and the totals row", async () => {
    const html = await sheet();
    expect(html).toContain("1,000");
    expect(html).toContain("Total");
  });

  it("carries no screen theme token onto paper", async () => {
    // The whole reason this is a separate component rather than a wrapper: on
    // a white sheet, `bg-muted` and `text-success` render as grey slabs or
    // vanish. Cells come from `exportValue`, which returns plain values, so a
    // column that gains a colour on screen cannot leak it here.
    const html = await sheet();
    for (const token of ["bg-muted", "text-success", "text-destructive", "text-primary", "bg-card"]) {
      expect(html).not.toContain(token);
    }
  });

  it("prints the coverage caveat, not just the screen", async () => {
    // The printed copy is the one that ends up in an argument, so the reason
    // the margin column has blanks in it has to travel with it.
    const html = await sheet({
      result: {
        rows: [row("a", "1000", null)],
        totals: row("__total__", "1000", null),
        meta: { rowCount: 1, baseCurrency: "LYD", coverage: { costed: 4, uncosted: 1 } },
      },
    });
    expect(html).toContain("4");
    expect(html).toContain("5");
  });

  it("prints how many documents are left out of the dollar figures", async () => {
    const html = await sheet({
      result: {
        rows: [row("a", "1000", "400")],
        totals: row("__total__", "1000", "400"),
        meta: { rowCount: 1, baseCurrency: "LYD", unmeasured: 3 },
      },
    });
    expect(html).toContain("3 document(s) have no dollar rate");
  });

  it("prints money in the measurement currency", async () => {
    const html = await sheet();
    expect(html).toContain("USD 1,000.00");
    expect(html).not.toContain("LYD");
  });

  it("prints the period it covers", async () => {
    // A report sheet with no period on it is a page of numbers nobody can place.
    const html = await sheet({}, "period=custom&from=2026-03-01&to=2026-03-31");
    expect(html).toContain("2026");
  });

  it("isolates user-typed strings so mixed scripts do not reorder on paper", async () => {
    const html = await sheet();
    expect(html).toContain("<bdi>");
  });
});

describe("the before/after view", () => {
  const data: BeforeAfter = {
    months: [{ month: "2026-05", label: "May label", lyd: { revenue: "1000", margin: "400", marginPct: "40" }, usd: { revenue: "100", margin: "40", marginPct: "40" } }],
    total: { lyd: { revenue: "1000", margin: "400", marginPct: "40" }, usd: { revenue: "100", margin: "40", marginPct: "40" } },
    expenses: { lyd: "50", usd: null, marginLessLyd: "350", marginLessUsd: null },
    stock: { lyd: "700", usd: "100", usdInLydToday: "720", cashRateToday: "7.2", cashRateDate: "2026-11-28" },
    coverage: { lyd: { costed: 2, total: 3 }, usd: { costed: 1, total: 2 } },
    unmeasured: { documents: 0, expenses: 1 },
    uncosted: { lyd: 0, usd: 0 },
    baseCurrency: "LYD",
    measureCurrency: "USD",
  };

  it("shows the month label, the cash rate's date and each side's coverage", async () => {
    const dict = await getDictionary("en");
    const html = renderToStaticMarkup(BeforeAfterView({ data, locale: "en", dict }));
    expect(html).toContain("May label");
    expect(html).toContain("Cash rate 7.2 (as of 2026-11-28)");
    expect(html).toContain("2 of 3 in dinars; 1 of 2 in dollars");
  });

  it("an unknown dollar expense total is a dash, never zero", async () => {
    const dict = await getDictionary("en");
    const html = renderToStaticMarkup(BeforeAfterView({ data, locale: "en", dict }));
    expect(html).not.toContain("$0");
    expect(html).toContain("—");
  });
});
