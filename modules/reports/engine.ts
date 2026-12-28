import { parseFilters } from "@/components/data-table/parse-filters";
import type { ParsedFilters } from "@/components/data-table/filter-types";
import {
  COMPARE_PRESETS,
  comparisonFor,
  resolvePeriod,
  type ComparePreset,
  type PeriodSettings,
} from "@/lib/reports/period";
import { LEGACY_TIME_KEYS, type ConcreteGrain } from "./time-grain";
import type { FilterDef } from "@/components/data-table/filter-types";
import type {
  AnyReportMeta,
  CompiledMeta,
  DimensionDef,
  ReportMetaDef,
  ReportParams,
} from "./types";

/**
 * The slice of AppSettings every report is resolved against.
 *
 * Narrower than AppSettingsView on purpose: this module is client-safe, and a
 * dependency on the whole settings row would drag the service in behind it.
 */
export type ReportSettings = PeriodSettings & { measureCurrency: string };

// ---------------------------------------------------------------------------
// The engine: URL in, resolved parameters out, and the href back.
//
// Client-safe on purpose. The parameter bar is a Server Component that renders
// links, the drill-down is a link, and the export endpoint re-parses the same
// string the screen was rendered from — all of which need this and none of
// which should need a database.
//
// Everything a report knows about its own state is here, which is what makes
// the three promises downstream true: a report is a shareable link, an export
// is exactly what the screen showed, and a saved view is a name plus a query
// string with no serialisation format of its own.
// ---------------------------------------------------------------------------

/**
 * Compiles a definition into a registry entry.
 *
 * Does the one check that cannot be a type: that `defaultDimension` names a
 * dimension the report actually declares. A typo there would silently ship a
 * report whose default grouping is whichever dimension happened to be first.
 */
export function defineReport<Row, Extra>(
  definition: ReportMetaDef<Row, Extra>,
): CompiledMeta<Row, Extra> {
  const { defaultDimension, dimensions } = definition;
  if (defaultDimension && !dimensions?.some((d) => d.key === defaultDimension)) {
    throw new Error(
      `Report "${definition.key}": defaultDimension "${defaultDimension}" is not one of its dimensions.`,
    );
  }
  return {
    ...definition,
    permissions: [
      definition.permission,
      ...(definition.extraPermissions ?? []).filter((key) => key !== definition.permission),
    ],
  };
}

const firstDimension = (report: AnyReportMeta): DimensionDef | null =>
  report.dimensions?.[0] ?? null;

/** The dimension the URL asks for, or the report's default. Never an error. */
function resolveDimension(report: AnyReportMeta, search: URLSearchParams): DimensionDef | null {
  const dimensions = report.dimensions;
  if (!dimensions?.length) return null;

  const requested = search.get("by");
  const found = dimensions.find((d) => d.key === requested);
  if (found) return found;

  // A stale saved view or a hand-edited URL naming a dimension this report
  // does not have. Falling back is right; grouping by something the report
  // cannot group by is not, and erroring would break every old link the day a
  // dimension is renamed.
  const fallback = dimensions.find((d) => d.key === report.defaultDimension);
  return fallback ?? firstDimension(report);
}

function resolveCompare(report: AnyReportMeta, search: URLSearchParams): ComparePreset {
  // A report that opted out has no meaningful comparison: comparing a stock
  // valuation against last month's compares a position to a position and reads
  // as a change that never happened. The parameter is dropped, not honoured.
  if (!report.compare) return "none";
  const raw = search.get("compare");
  return COMPARE_PRESETS.includes(raw as ComparePreset) ? (raw as ComparePreset) : "none";
}

/** URLSearchParams in the shape `parseFilters` reads. */
function rawParams(search: URLSearchParams): Record<string, string | string[] | undefined> {
  const raw: Record<string, string | string[] | undefined> = {};
  for (const key of new Set(search.keys())) {
    const all = search.getAll(key);
    raw[key] = all.length > 1 ? all : all[0];
  }
  return raw;
}

function resolveFilters(
  report: AnyReportMeta,
  search: URLSearchParams,
  defs: readonly FilterDef[] | undefined = report.filters,
): ParsedFilters {
  return defs?.length ? parseFilters(rawParams(search), defs) : {};
}

/**
 * Old spellings, rewritten before anything reads them: `?by=day|week|month`
 * from before "Over time" became one tab. A saved view keeps opening on the
 * view it was saved as.
 */
function upgradeSearch(report: AnyReportMeta, search: URLSearchParams): URLSearchParams {
  const by = search.get("by") as ConcreteGrain | null;
  if (!by || !LEGACY_TIME_KEYS.includes(by)) return search;
  if (!report.dimensions?.some((d) => d.key === "time")) return search;
  const upgraded = new URLSearchParams(search);
  upgraded.set("by", "time");
  if (!upgraded.has("grain")) upgraded.set("grain", by);
  return upgraded;
}

/**
 * Report-specific parameters, through the report's own Zod schema.
 *
 * Parsed leniently: every field must declare a default, and nonsense input
 * falls back to it rather than throwing. A report is a read behind a
 * permission; a malformed link should show the default view, not a 500.
 */
function resolveExtras<Extra>(report: AnyReportMeta, search: URLSearchParams, currency: string): Extra {
  if (!report.extras) return {} as Extra;
  const raw = { currency, ...Object.fromEntries(search.entries()) };
  const parsed = report.extras.safeParse(raw);
  return (parsed.success ? parsed.data : report.extras.parse({ currency })) as Extra;
}

/**
 * The whole of a report's state, resolved from the URL and nothing else.
 *
 * `now` is injected rather than read from the clock so a report is a pure
 * function of its inputs — which is what lets the export endpoint reproduce the
 * screen exactly, and what makes the tests table-driven.
 */
export function parseReportParams<Row, Extra>(
  report: CompiledMeta<Row, Extra>,
  rawSearch: URLSearchParams,
  settings: ReportSettings,
  now: Date,
  /**
   * The report's filters with their options filled in. Options that come from
   * the period's own data (which customers bought) are only known on the
   * server, after a first parse; values are kept only when they are offered.
   */
  filterDefs?: readonly FilterDef[],
): ReportParams<Extra> {
  const search = upgradeSearch(report as AnyReportMeta, rawSearch);
  const period = resolvePeriod(
    {
      period: search.get("period") ?? undefined,
      from: search.get("from") ?? undefined,
      to: search.get("to") ?? undefined,
    },
    settings,
    now,
  );
  const compare = resolveCompare(report as AnyReportMeta, search);

  return {
    measureCurrency: settings.measureCurrency,
    period,
    previous: comparisonFor(period, compare, settings),
    compare,
    dimension: resolveDimension(report as AnyReportMeta, search),
    filters: resolveFilters(report as AnyReportMeta, search, filterDefs),
    extra: resolveExtras<Extra>(report as AnyReportMeta, search, settings.measureCurrency),
    search,
    q: (search.get("q") ?? "").trim(),
  };
}

/**
 * The query string for a set of parameters, with defaults omitted.
 *
 * Omitting defaults is not cosmetic: `&compare=none&direction=sale` on every
 * link makes two identical views look like different ones in a saved-view list,
 * which is exactly the signal the saved-view list exists to carry.
 */
export function reportQuery<Row, Extra>(
  report: CompiledMeta<Row, Extra>,
  params: ReportParams<Extra>,
): URLSearchParams {
  const search = new URLSearchParams();

  if (params.period.preset !== "this-month") search.set("period", params.period.preset);
  if (params.period.preset === "custom") {
    const from = params.search.get("from");
    const to = params.search.get("to");
    if (from) search.set("from", from);
    if (to) search.set("to", to);
  }
  if (params.compare !== "none") search.set("compare", params.compare);
  if (params.dimension && params.dimension.key !== report.defaultDimension) {
    search.set("by", params.dimension.key);
  }

  for (const [id, value] of Object.entries(params.filters)) {
    if (!value) continue;
    const def = { id };
    if (value.values.length) search.set(def.id, value.values.join(","));
    if (value.from) search.set(`${def.id}From`, value.from);
    if (value.to) search.set(`${def.id}To`, value.to);
  }

  // Extras are compared against the schema's own defaults, so a report never
  // has to restate which of its values are the boring ones.
  if (report.extras) {
    const defaults = report.extras.safeParse({ currency: params.measureCurrency });
    const baseline = (defaults.success ? defaults.data : {}) as Record<string, unknown>;
    for (const [key, value] of Object.entries(params.extra as Record<string, unknown>)) {
      if (value === undefined || value === null) continue;
      if (baseline[key] === value) continue;
      search.set(key, String(value));
    }
  }

  if (params.q) search.set("q", params.q);

  return search;
}

/**
 * Parameter order, fixed.
 *
 * Order is meaningless to the server and entirely meaningful to the saved-view
 * list: two links to the same view that spell themselves differently show up as
 * two views, which is precisely the signal that list exists to carry. Anything
 * not named here follows, sorted, so a report's own extras are stable too.
 */
const KEY_ORDER = ["period", "from", "to", "compare", "by"];

function canonical(query: URLSearchParams): string {
  const rank = (key: string) => {
    const index = KEY_ORDER.indexOf(key);
    return index === -1 ? KEY_ORDER.length : index;
  };
  const entries = [...query.entries()].sort(
    ([a], [b]) => rank(a) - rank(b) || a.localeCompare(b),
  );
  return new URLSearchParams(entries).toString();
}

const href = (key: string, query: URLSearchParams) => {
  const rendered = canonical(query);
  return rendered ? `/reports/${key}?${rendered}` : `/reports/${key}`;
};

export function reportHref<Row, Extra>(
  report: CompiledMeta<Row, Extra>,
  params: ReportParams<Extra>,
): string {
  return href(report.key, reportQuery(report, params));
}

/**
 * A link to the same report with one parameter changed — what every control in
 * the parameter bar renders as. Changing a parameter never clears the others,
 * so switching dimension keeps the period the reader had chosen.
 */
export function reportHrefWith<Row, Extra>(
  report: CompiledMeta<Row, Extra>,
  params: ReportParams<Extra>,
  changes: Record<string, string | null>,
): string {
  const query = reportQuery(report, params);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) query.delete(key);
    else query.set(key, value);
  }
  return href(report.key, query);
}

/**
 * The period part of a report's URL, for a drill-down into a list page.
 *
 * List pages speak `dateFrom` / `dateTo` with an INCLUSIVE end, so the
 * exclusive upper bound is stepped back a day here. Getting that wrong shows
 * the reader an extra day of invoices under a total that never included them.
 */
export function drillDateRange(params: ReportParams<unknown>): {
  dateFrom: string;
  dateTo: string;
} {
  // Both bounds are LOCAL midnights, which in UTC can sit on the previous
  // date (Tripoli's 1 Oct starts at 30 Sep 22:00Z). Reading the date half a
  // day inside each bound lands on the local date for any zone within ±12h.
  const HALF_DAY = 43_200_000;
  const day = (date: Date) => date.toISOString().slice(0, 10);
  return {
    dateFrom: day(new Date(params.period.from.getTime() + HALF_DAY)),
    dateTo: day(new Date(params.period.to.getTime() - HALF_DAY)),
  };
}
