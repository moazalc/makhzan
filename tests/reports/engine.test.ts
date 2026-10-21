import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineReport, parseReportParams, reportHref, reportHrefWith } from "@/modules/reports/engine";
import type { ReportSettings } from "@/modules/reports/engine";

// ---------------------------------------------------------------------------
// The reports engine: the part that turns a URL into resolved parameters, and a
// report definition into everything around it.
//
// Tested against a fixture definition declared here rather than against a real
// report, so these assertions are about the ENGINE and cannot be made to pass by
// changing what sales-margin happens to do.
//
// The load-bearing claim is that a report's entire state lives in the URL. That
// is what makes a report a shareable link, what lets the export endpoint rebuild
// exactly what the screen showed by re-parsing the same string, and what makes a
// saved view a row holding nothing but a name and a query string.
// ---------------------------------------------------------------------------

const SETTINGS: ReportSettings = {
  fiscalYearStartMonth: 1,
  timezone: "Africa/Tripoli",
  weekStartDay: 0,
  baseCurrency: "LYD",
};
const NOW = new Date("2026-09-15T09:00:00.000Z");

type Row = { id: string; label: string; value: number };

/** A report with every optional feature turned on. */
const sliceable = defineReport<Row, { direction: "sale" | "purchase" }>({
  key: "fixture-sliceable",
  permission: "reports:sales",
  extraPermissions: ["invoices:read"],
  title: { en: "Fixture", ar: "نموذج" },
  description: { en: "A fixture report.", ar: "تقرير نموذجي." },
  section: { en: "Fixtures", ar: "نماذج" },
  compare: true,
  dimensions: [
    { key: "party", label: { en: "Customer", ar: "الزبون" }, chart: "grouped-bar" },
    { key: "product", label: { en: "Product", ar: "الصنف" }, chart: "horizontal-bar" },
    { key: "month", label: { en: "Month", ar: "الشهر" }, chart: "line" },
  ],
  defaultDimension: "party",
  filters: [
    {
      id: "categoryId",
      type: "select",
      label: { en: "Category", ar: "الفئة" },
      options: [{ value: "c1", label: { en: "Filters", ar: "فلاتر" } }],
    },
  ],
  extras: z.object({ direction: z.enum(["sale", "purchase"]).default("sale") }),
  async run() {
    return {
      rows: [],
      totals: null,
      meta: { rowCount: 0, baseCurrency: "LYD" },
    };
  },
  columns: () => [],
});

/** A report with one fixed shape and no comparison — a position, not a flow. */
const fixed = defineReport<Row, Record<string, never>>({
  key: "fixture-fixed",
  permission: "reports:inventory",
  title: { en: "Position", ar: "الوضع" },
  description: { en: "A position.", ar: "وضع." },
  section: { en: "Fixtures", ar: "نماذج" },
  compare: false,
  async run() {
    return { rows: [], totals: null, meta: { rowCount: 0, baseCurrency: "LYD" } };
  },
  columns: () => [],
});

const parse = (query: string, def = sliceable) =>
  parseReportParams(def, new URLSearchParams(query), SETTINGS, NOW);

describe("parseReportParams — period", () => {
  it("resolves the period named in the URL", () => {
    const params = parse("period=last-month");
    expect(params.period.preset).toBe("last-month");
    expect(params.period.from.toISOString()).toBe("2026-07-31T22:00:00.000Z");
  });

  it("falls back to this-month when the URL says nothing", () => {
    expect(parse("").period.preset).toBe("this-month");
  });
});

describe("parseReportParams — dimensions", () => {
  it("uses the dimension named in the URL", () => {
    expect(parse("by=product").dimension?.key).toBe("product");
  });

  it("falls back to the report's default when absent", () => {
    expect(parse("").dimension?.key).toBe("party");
  });

  it("falls back to the default when the URL names a dimension this report lacks", () => {
    // A stale saved view, or a hand-edited URL. Neither should error, and
    // neither may silently group by something the report cannot group by.
    expect(parse("by=salesperson").dimension?.key).toBe("party");
  });

  it("is null for a report that declares no dimensions", () => {
    expect(parse("by=product", fixed).dimension).toBeNull();
  });
});

describe("parseReportParams — comparison", () => {
  it("resolves a previous window when the report allows comparison", () => {
    const params = parse("period=this-month&compare=previous-year");
    expect(params.compare).toBe("previous-year");
    expect(params.previous?.from.toISOString()).toBe("2025-08-31T22:00:00.000Z");
  });

  it("returns no previous window when none was asked for", () => {
    expect(parse("period=this-month").previous).toBeNull();
  });

  it("refuses comparison on a report that opted out", () => {
    // Comparing a stock valuation against last month's is meaningless: a
    // valuation is a position, not a flow. The engine drops the parameter
    // rather than producing a number nobody should read.
    const params = parse("compare=previous-year", fixed);
    expect(params.compare).toBe("none");
    expect(params.previous).toBeNull();
  });
});

describe("parseReportParams — filters and extras", () => {
  it("parses the report's own filters out of the URL", () => {
    expect(parse("categoryId=c1").filters.categoryId.values).toEqual(["c1"]);
  });

  it("ignores a filter value the report never declared", () => {
    expect(parse("categoryId=nope").filters.categoryId.values).toEqual([]);
  });

  it("parses report-specific extras through the report's own schema", () => {
    expect(parse("direction=purchase").extra.direction).toBe("purchase");
  });

  it("falls back to the extras' declared defaults on nonsense input", () => {
    expect(parse("direction=sideways").extra.direction).toBe("sale");
    expect(parse("").extra.direction).toBe("sale");
  });
});

describe("reportHref — the URL is the whole state", () => {
  it("round-trips: the href a report renders re-parses to the same parameters", () => {
    const original = parse("period=custom&from=2026-03-01&to=2026-03-31&by=product&compare=previous-period&direction=purchase&categoryId=c1");
    const href = reportHref(sliceable, original);
    const search = href.slice(href.indexOf("?") + 1);
    const reparsed = parse(search);

    expect(reparsed.period.from.getTime()).toBe(original.period.from.getTime());
    expect(reparsed.period.to.getTime()).toBe(original.period.to.getTime());
    expect(reparsed.dimension?.key).toBe("product");
    expect(reparsed.compare).toBe("previous-period");
    expect(reparsed.extra.direction).toBe("purchase");
    expect(reparsed.filters.categoryId.values).toEqual(["c1"]);
  });

  it("points at the report's own route", () => {
    expect(reportHref(sliceable, parse(""))).toContain("/reports/fixture-sliceable");
  });

  it("serialises the same state the same way, however it was reached", () => {
    // Parameter ORDER is semantically irrelevant to a server and completely
    // relevant to a saved-view list: two links to the same view that spell
    // themselves differently show up as two views, which is exactly the signal
    // that list exists to carry.
    const viaOne = reportHrefWith(sliceable, parse("by=product"), { period: "last-month" });
    const viaTwo = reportHrefWith(sliceable, parse("period=last-month"), { by: "product" });
    expect(viaOne).toBe(viaTwo);
  });

  it("omits defaults so a plain link stays readable", () => {
    // A shared link full of &compare=none&direction=sale is noise, and it makes
    // two identical views look like different ones in a saved-view list.
    const href = reportHref(sliceable, parse(""));
    expect(href).not.toContain("compare=");
    expect(href).not.toContain("direction=sale");
  });
});

describe("parseReportParams — base currency", () => {
  it("carries the books' currency into every report's parameters", () => {
    // Columns format money and cannot reach settings themselves, so the engine
    // resolves it once. Hardcoding it would render a USD-based business's
    // figures with a dinar sign on every report at once.
    expect(parse("").baseCurrency).toBe("LYD");
  });

  it("carries whatever the books are actually kept in", () => {
    const params = parseReportParams(
      sliceable,
      new URLSearchParams(""),
      { ...SETTINGS, baseCurrency: "USD" },
      NOW,
    );
    expect(params.baseCurrency).toBe("USD");
  });
});

describe("defineReport — guardrails", () => {
  it("keeps the permissions a report needs, its own first", () => {
    expect(sliceable.permissions).toEqual(["reports:sales", "invoices:read"]);
    expect(fixed.permissions).toEqual(["reports:inventory"]);
  });

  it("rejects a default dimension the report does not declare", () => {
    // A typo here would silently ship a report whose default grouping is
    // whatever the first dimension happens to be, which is not what was meant.
    expect(() =>
      defineReport<Row, Record<string, never>>({
        key: "fixture-broken",
        permission: "reports:sales",
        title: { en: "Broken", ar: "معطل" },
        description: { en: "", ar: "" },
        section: { en: "Fixtures", ar: "نماذج" },
        compare: false,
        dimensions: [{ key: "party", label: { en: "Customer", ar: "الزبون" }, chart: "bar" }],
        defaultDimension: "product",
        async run() {
          return { rows: [], totals: null, meta: { rowCount: 0, baseCurrency: "LYD" } };
        },
        columns: () => [],
      }),
    ).toThrow(/defaultDimension/);
  });
});
