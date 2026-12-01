import "server-only";
import { getSettings } from "@/modules/settings/service";
import { MEASURE_CURRENCY } from "@/lib/measure";
import type { FilterDef } from "@/components/data-table/filter-types";
import { parseReportParams } from "./engine";
import { getReportFilters } from "./registry";
import type { AnyReport, ReportParams, ReportResult } from "./types";

// ---------------------------------------------------------------------------
// A report, from a URL to its numbers — the one path the page, the export and
// the print sheet all take, so the three can never disagree.
//
// Two steps the engine cannot do alone, because both need the database:
//
//   * FILTER OPTIONS from the period's data. Values are only kept when they
//     are offered, so the URL is parsed once for the period, the options are
//     loaded for it, and the filters are parsed again against them.
//
//   * THE SEARCH BOX. It narrows the rows after the query, and the totals are
//     recomputed from what is left (the report's `summarize`), so the footer
//     and the cards describe exactly the rows on screen.
// ---------------------------------------------------------------------------

export type ResolvedReport = {
  params: ReportParams<Record<string, unknown>>;
  filters: FilterDef[];
};

export function toSearch(raw: Record<string, string | string[] | undefined>): URLSearchParams {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    for (const entry of Array.isArray(value) ? value : [value]) search.append(key, entry);
  }
  return search;
}

export async function resolveReport(
  report: AnyReport,
  search: URLSearchParams,
  /** Off when only the columns are wanted: they never depend on a filter. */
  { withFilters = true }: { withFilters?: boolean } = {},
): Promise<ResolvedReport> {
  const settings = await getSettings();
  const reportSettings = {
    fiscalYearStartMonth: settings.fiscalYearStartMonth,
    timezone: settings.timezone,
    weekStartDay: settings.weekStartDay,
    baseCurrency: settings.baseCurrency,
    measureCurrency: MEASURE_CURRENCY,
  };
  const now = new Date();
  const first = parseReportParams(report, search, reportSettings, now);
  const load = withFilters ? getReportFilters(report.key) : null;
  if (!load) return { params: first, filters: report.filters ?? [] };

  const filters = await load(first);
  return { params: parseReportParams(report, search, reportSettings, now, filters), filters };
}

/** Rows whose search text contains every word typed, in any order and case. */
function matches(text: string, q: string): boolean {
  const hay = text.toLocaleLowerCase();
  return q
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => hay.includes(word));
}

export async function runReport(report: AnyReport, params: ReportParams<unknown>): Promise<ReportResult<unknown>> {
  const result = await report.run(params);
  if (!params.q || !report.searchText) return result;

  const narrow = (rows: unknown[]) => rows.filter((row) => matches(report.searchText!(row), params.q));
  const totals = (rows: unknown[]) => (report.summarize ? report.summarize(rows) : null);
  const rows = narrow(result.rows);
  const previousRows = result.previous ? narrow(result.previous.rows) : null;

  return {
    ...result,
    rows,
    totals: totals(rows),
    previous: result.previous && previousRows ? { rows: previousRows, totals: totals(previousRows) } : null,
    asides: result.asides?.filter((aside) => matches(report.searchText!(aside.row), params.q)),
    meta: { ...result.meta, rowCount: rows.length },
  };
}
