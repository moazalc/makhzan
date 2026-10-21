import { cn } from "@/lib/utils";
import { formatNumber } from "@/lib/format";
import type { Column } from "@/components/data-table/types";
import type { AnyReportMeta, ReportParams } from "@/modules/reports/types";

// ---------------------------------------------------------------------------
// The "change" columns, built from the report's OWN declared measures.
//
// A report already says which of its numbers are the headline ones, and how to
// read each off a row, in `chartSeries`. Reusing that here means a report never
// declares its measures twice, and a new measure cannot appear on the chart but
// go missing from the comparison.
//
// Two refusals do the real work:
//
//   * A row with no counterpart in the previous window shows a dash, not
//     "+100%". A brand-new customer is not up 100% — there is nothing to be up
//     from, and a percentage against zero is arithmetic pretending to be
//     information.
//
//   * A measure that is itself unknown (a margin blanked because its cost was
//     never recorded) has no change either. Putting a delta beside a cell that
//     deliberately has no value is how the blank stops meaning anything.
// ---------------------------------------------------------------------------

const NONE = "—";

export function comparisonColumns<Row>(
  report: AnyReportMeta,
  params: ReportParams<Record<string, unknown>>,
  previousRows: Row[],
): Column<Row>[] {
  const series = report.chartSeries?.(params) ?? [];
  if (series.length === 0 || params.dimension?.compareRows === false) return [];

  const rowId = report.rowId ?? (() => "");
  const before = new Map(previousRows.map((row) => [rowId(row), row]));

  return series.map((measure) => ({
    id: `${measure.id}__delta`,
    header: {
      en: `${measure.label.en} Δ`,
      ar: `${measure.label.ar} Δ`,
    },
    align: "end" as const,
    cell: (row: Row, { locale }) => {
      const delta = change(measure.value, row, before.get(rowId(row)));
      if (delta === null) {
        return <span className="text-muted-foreground">{NONE}</span>;
      }
      return (
        <span
          className={cn(
            "tabular-nums",
            delta.amount > 0 && "text-success",
            delta.amount < 0 && "text-destructive",
          )}
        >
          {delta.amount > 0 ? "+" : ""}
          {formatNumber(delta.amount, locale)}
          {delta.pct !== null && (
            <span className="ms-1 text-xs text-muted-foreground">
              ({delta.pct > 0 ? "+" : ""}
              {formatNumber(delta.pct, locale)}%)
            </span>
          )}
        </span>
      );
    },
    exportValue: (row: Row) => change(measure.value, row, before.get(rowId(row)))?.amount ?? null,
    exportFormat: "money" as const,
  }));
}

/**
 * The change between two readings of one measure.
 *
 * Null when either side is missing or not a number — which covers both the
 * new-this-period row and the deliberately blank margin. The percentage is
 * additionally null when the previous value was zero: a change from nothing is
 * a fact, but a percentage of nothing is not.
 */
export function change<Row>(
  read: (row: Row) => number,
  current: Row,
  previous: Row | undefined,
): { amount: number; pct: number | null } | null {
  if (previous === undefined) return null;

  const now = read(current);
  const then = read(previous);
  if (!Number.isFinite(now) || !Number.isFinite(then)) return null;

  const amount = now - then;
  return { amount, pct: then === 0 ? null : (amount / Math.abs(then)) * 100 };
}
