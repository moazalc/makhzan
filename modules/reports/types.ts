import type { z } from "zod";
import type { LucideIcon } from "lucide-react";
import type { Column } from "@/components/data-table/types";
import type { FilterDef, ParsedFilters } from "@/components/data-table/filter-types";
import type { LocalizedLabel } from "@/lib/navigation";
import type { PermissionKey } from "@/lib/rbac/permissions";
import type { ComparePreset, ResolvedPeriod } from "@/lib/reports/period";

// ---------------------------------------------------------------------------
// The report contract. Client-safe: no server-only imports, because the hub,
// the parameter bar and the chart all read these types.
//
// A report declares what it is and what it needs; the engine owns everything
// around it — the period picker, the dimension selector, the filter bar, the
// URL round-trip, the chart shape, the export adapter and the print route. That
// is the whole point: report #7 should cost an hour, and a new SLICE of an
// existing report should cost a line.
// ---------------------------------------------------------------------------

/**
 * The shapes the chart layer knows how to draw.
 *
 * A dimension declares which one its slice reads best as (see `DimensionDef`);
 * the user never picks a chart type from a dropdown. "Profit by 200 customers
 * as a pie" is a legible-looking illegible chart, and offering it is how it
 * gets made.
 */
export type ChartKind =
  | "none"
  | "grouped-bar"
  | "stacked-bar"
  | "horizontal-bar"
  | "line"
  | "pie";

/**
 * One way of slicing a report — the knob, made an engine concept.
 *
 * Declared as data so the engine can render the selector, keep the URL, label
 * the grouped column, build the drill-down link and choose the chart shape,
 * without the report re-implementing any of it. Adding "profit by supplier"
 * later is one entry in this list.
 *
 * The line this does not cross: the list is written in TypeScript, is finite,
 * and every measure behind it is still computed by the module that owns the
 * data. Users pick from a menu; they never define a measure, a join or a filter
 * expression. Making this configurable from the database would turn it into the
 * query builder the design deliberately refuses.
 */
export type DimensionDef = {
  /** URL value, e.g. `?by=party`. */
  key: string;
  label: LocalizedLabel;
  chart: ChartKind;
  /**
   * Cap on rows shown in the chart (not the table). A ranking of 200 customers
   * is a table; a chart of it is a smear.
   */
  chartTopN?: number;
  /**
   * False when a row has no counterpart in another window — a document, a
   * day — so the comparison's per-row change columns would be all dashes.
   */
  compareRows?: boolean;
};

/**
 * A report-specific knob, rendered by the shared parameter bar.
 *
 * The general form of what `?direction=` and `?side=` are: a URL parameter with
 * a finite, code-written set of values. Declaring it here rather than building
 * a control per report is what keeps the bar one component — and what stops the
 * next report inventing a third way to render a two-option switch.
 *
 * Same line as `DimensionDef`: the options are written in TypeScript and the
 * reader picks from them. Nothing here lets anyone define a value of their own.
 */
export type ReportControl = {
  /** URL parameter. Must be a field of the report's `extras` schema. */
  key: string;
  label: LocalizedLabel;
  options: { value: string; label: LocalizedLabel }[];
};

/** What the reader needs in order to trust the figure. */
export type ReportMeta = {
  rowCount: number;
  /** `AppSettings.baseCurrency` — every summed measure is denominated in it. */
  baseCurrency: string;
  /**
   * Line counts behind a margin figure. Rendered as "margin computed on 412 of
   * 431 lines" whenever `uncosted > 0`, on the screen AND on the print sheet.
   *
   * Never a footnote in a dictionary string: it is data, because a partially
   * known answer that says so beats a complete-looking wrong one, and because
   * the printed copy is the one that ends up in an argument.
   */
  coverage?: { costed: number; uncosted: number };
  /**
   * Sales only: the same counts for the DINAR margin, where `coverage` counts
   * the dollar margin the report shows (over measured documents only). Read by
   * the before/after page, which sets the two measures side by side.
   */
  coverageBase?: { costed: number; uncosted: number };
  /**
   * Stock only: holdings with no DINAR cost, where `coverage` counts on the
   * dollar cost the report shows. Read by the before/after page, which sets
   * the two measures side by side.
   */
  uncostedBase?: number;
  /**
   * A figure that had to be converted at read time to be shown at all, with the
   * rate and date it used. Display-only, never persisted (architecture §21).
   */
  liveConversion?: { currency: string; rate: string; on: Date }[];
  /**
   * Every currency with something outstanding, for a report that reports ONE at
   * a time (R1). Without it, a reader looking at the dinar view has no way to
   * know a dollar debt exists at all.
   */
  currencies?: string[];
  /**
   * Open documents aged from their invoice date because no due date was ever
   * set. Named on the screen: it changes how the buckets should be read, and
   * `dueDate` is nullable and often unset in practice.
   */
  agedFromInvoiceDate?: number;
  /**
   * Documents in the window with no dollar rate on file. They count in the
   * base figures but are left out of every dollar figure — never measured as
   * zero — and the screen and the print sheet say how many.
   */
  unmeasured?: number;
};

/**
 * A row shown outside the ranking.
 *
 * Exists for the walk-in party: every counter sale books against one shared
 * customer, so grouped naively by party it is an enormous row sitting above
 * every real customer and meaning nothing except "the till". It is a real
 * number and must not vanish, so it is rendered above the table and counted in
 * the totals — it is simply not a customer, and letting it compete with
 * customers makes the ranking useless.
 */
export type ReportAside<Row> = {
  label: LocalizedLabel;
  row: Row;
};

export type ReportResult<Row> = {
  rows: Row[];
  /** The footer row. Null for a report whose columns cannot be summed. */
  totals?: Row | null;
  /** The same shape over the comparison window, when one was asked for. */
  previous?: { rows: Row[]; totals?: Row | null } | null;
  asides?: ReportAside<Row>[];
  meta: ReportMeta;
};

/** Everything a report's `run` is given, parsed from the URL and nothing else. */
export type ReportParams<Extra> = {
  /**
   * The books' currency, resolved once by the engine.
   *
   * Here rather than read per report because `columns` is synchronous and
   * formats money: without it every column file would either hardcode a
   * currency or take an async detour, and hardcoding renders a USD-based
   * business's figures with a dinar sign on every report at once.
   */
  baseCurrency: string;
  /**
   * The currency the business is MEASURED in (`MEASURE_CURRENCY`): what a
   * report of flows (sales, margin, stock value) is shown in. Holdings stay in
   * their own currency.
   */
  measureCurrency: string;
  period: ResolvedPeriod;
  /** The comparison window, or null. */
  previous: ResolvedPeriod | null;
  compare: ComparePreset;
  /** The active dimension, or null for a report with one fixed shape. */
  dimension: DimensionDef | null;
  filters: ParsedFilters;
  /** Report-specific parameters, parsed through the report's own schema. */
  extra: Extra;
  /** The query as it arrived, so drill-down links can carry the period along. */
  search: URLSearchParams;
  /** The table's search box, trimmed. Narrows the rows, the totals and the cards alike. */
  q: string;
};

/**
 * A report definition. Six obligations and no more; three of them optional.
 *
 * `run` is the load-bearing one: ONE function, one set of numbers. The screen,
 * the export and the print route all call it, so there is never a second query
 * that could disagree with the first.
 */
export type ReportMetaDef<Row, Extra> = {
  key: string;
  /** The report's own subject key. Enforced in `run` and used to hide the hub entry. */
  permission: PermissionKey;
  /**
   * The `:read` of every module this report reaches into. Enforced alongside
   * `permission`, so a reports grant can never widen what someone already sees.
   */
  extraPermissions?: PermissionKey[];
  title: LocalizedLabel;
  description: LocalizedLabel;
  /** Groups the report on the hub. */
  section: LocalizedLabel;
  icon?: LucideIcon;
  /**
   * Whether a previous-period comparison means anything here. False for a
   * position (a stock valuation), true for a flow (sales in a month).
   */
  compare: boolean;
  dimensions?: DimensionDef[];
  defaultDimension?: string;
  /** Report-specific switches, rendered by the shared parameter bar. */
  controls?: ReportControl[];
  filters?: FilterDef[];
  /** Report-specific URL parameters. Must supply a default for every field. */
  extras?: z.ZodType<Extra>;
  columns: (params: ReportParams<Extra>) => Column<Row>[];
  /** The row identity used by the table and the chart. */
  rowId?: (row: Row) => string;
  /** The label a chart puts on a row's axis. */
  rowLabel?: (row: Row) => string;
  /** The measures a chart plots, in order. */
  chartSeries?: (params: ReportParams<Extra>) => {
    id: string;
    label: LocalizedLabel;
    value: (row: Row) => number;
  }[];
  /**
   * The "how is this counted?" text, shown as the amber help icon by the title.
   * Each entry is one paragraph; the first is its heading.
   */
  help?: (params: ReportParams<Extra>) => LocalizedLabel[] | null;
  /** A tab's name when it should differ from the dimension's own (Customers → Vendors). */
  dimensionLabel?: (dimension: DimensionDef, params: ReportParams<Extra>) => LocalizedLabel;
  /** The text a row is found by from the table's search box. */
  searchText?: (row: Row) => string;
  /**
   * The totals row recomputed from a subset of rows — what the footer and the
   * cards show once the search box narrows the table. Without it, a searched
   * table has no totals row rather than one that disagrees with it.
   */
  summarize?: (rows: Row[]) => Row | null;
  /** Rows the chart leaves out, though the table keeps them (the counter customer). */
  inChart?: (row: Row) => boolean;
  /** The columns shown as cards above the table, in order. Defaults to the first four figures. */
  kpis?: (params: ReportParams<Extra>) => string[];
  /** A short figure under a card's value, e.g. the margin under gross profit. */
  kpiNote?: (columnId: string, totals: Row, params: ReportParams<Extra>) => string | null;
  /**
   * A URL into an EXISTING list page with filters pre-applied. Never a detail
   * view of its own: "which invoices make up this customer's 40,000?" is
   * answered by /invoices, a page that already paginates and already exports.
   */
  drillTo?: (row: Row, params: ReportParams<Extra>) => string | null;
};

/**
 * A report's `run`, which is the only server-only half of a definition.
 *
 * Split out because the nav and the hub need a report's metadata in the CLIENT
 * bundle, and `run` reaches into a `server-only` service. Keeping them in one
 * object would drag Prisma into the topbar — which fails the build rather than
 * failing quietly, but only at build time and only once someone tries.
 */
export type ReportRunner<Row, Extra> = (
  params: ReportParams<Extra>,
) => Promise<ReportResult<Row>>;

/** Metadata plus resolved permissions — what the client-safe catalogue holds. */
export type CompiledMeta<Row = never, Extra = never> = ReportMetaDef<Row, Extra> & {
  /** `permission` followed by `extraPermissions`, deduped. */
  permissions: PermissionKey[];
};

/** Metadata plus its runner — what the server-side registry holds. */
export type CompiledReport<Row = never, Extra = never> = CompiledMeta<Row, Extra> & {
  run: ReportRunner<Row, Extra>;
};

/* eslint-disable @typescript-eslint/no-explicit-any -- the catalogue is
   heterogeneous by construction: every entry has a different Row and Extra, and
   the engine only ever touches them through the definition's own callbacks. */
export type AnyReportMeta = CompiledMeta<any, any>;
export type AnyReport = CompiledReport<any, any>;
