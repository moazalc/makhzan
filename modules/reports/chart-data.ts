import type { Locale } from "@/lib/i18n/config";
import type { ChartPoint, ChartSeries } from "@/components/reports/report-chart";
import type { AnyReportMeta, ChartKind, ReportParams } from "./types";

// ---------------------------------------------------------------------------
// Rows → chart points.
//
// Server-side and plain data, so the chart itself is a small client island that
// receives numbers rather than a component that fetches them. The report has
// already declared its measures in `chartSeries`; this reads them off each row
// once and hands over an array Recharts can plot without knowing anything about
// invoices.
// ---------------------------------------------------------------------------

export type ChartData = {
  kind: ChartKind;
  points: ChartPoint[];
  series: ChartSeries[];
};

/**
 * How many rows a shape can carry before it stops being readable.
 *
 * A ranking is capped: twenty-five customers on one axis is a smear, and the
 * table beneath already carries every row. A TIME SERIES is never capped —
 * cropping it would silently show a shorter period than the one the header
 * claims, which is a lie rather than an abbreviation.
 */
const UNCAPPED: ChartKind[] = ["line"];
const DEFAULT_TOP_N = 12;

export function chartDataFor<Row>(
  report: AnyReportMeta,
  params: ReportParams<Record<string, unknown>>,
  rows: Row[],
  locale: Locale = "en",
): ChartData {
  const kind = params.dimension?.chart ?? "none";
  const series = report.chartSeries?.(params) ?? [];

  if (kind === "none" || series.length === 0) {
    return { kind: "none", points: [], series: [] };
  }

  const label = report.rowLabel ?? (() => "");
  const id = report.rowId ?? (() => "");

  const charted = report.inChart ? rows.filter((row) => report.inChart!(row)) : rows;
  const capped = UNCAPPED.includes(kind)
    ? charted
    : charted.slice(0, params.dimension?.chartTopN ?? DEFAULT_TOP_N);

  const points: ChartPoint[] = capped.map((row) => {
    const point: ChartPoint = { id: id(row), label: label(row) };
    for (const measure of series) {
      const value = measure.value(row);
      // NaN is how a report says "this row's measure is not known" — a margin
      // blanked because its cost was never recorded. It becomes null, which
      // Recharts renders as a GAP. A zero would draw a bar on the baseline and
      // claim we earned nothing, which is a different and wrong statement.
      point[measure.id] = Number.isFinite(value) ? value : null;
    }
    return point;
  });

  return {
    kind,
    points,
    series: series.map((measure) => ({ id: measure.id, label: measure.label[locale] })),
  };
}
