import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import { formatMoney, formatNumber } from "@/lib/format";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { cn } from "@/lib/utils";
import type { CellContext, Column } from "@/components/data-table/types";
import type { ExpenseSummary } from "@/modules/banking/reports";
import type { BankRateDifference } from "@/modules/invoices/bank-rate-report";
import type { AnyReportMeta, ReportParams, ReportResult } from "@/modules/reports/types";
import { change } from "./comparison-columns";

// ---------------------------------------------------------------------------
// The figures a report is opened for, as cards right under the bar — before
// the chart and the table, where they used to arrive last.
//
// Read off the totals row through the report's own columns, so a card can
// never show a number the table's footer disagrees with. With a comparison on,
// each card says how it moved; with the search box in use, the totals are the
// searched rows' (see modules/reports/resolve.ts), so the cards follow too.
// ---------------------------------------------------------------------------

export async function ReportCards({
  report,
  params,
  columns,
  result,
  expenses,
  bankRateDiff,
  ctx,
}: {
  report: AnyReportMeta;
  params: ReportParams<Record<string, unknown>>;
  columns: Column<unknown>[];
  result: ReportResult<unknown>;
  /** The period's recorded expenses, for viewers allowed to see them. */
  expenses: ExpenseSummary | null;
  /** The extra dollars transfers brought in at the bank rate; sale direction only. */
  bankRateDiff: BankRateDifference | null;
  ctx: CellContext;
}) {
  const totals = result.totals;
  if (totals == null) return null;
  const dict = await getDictionary(ctx.locale);
  const t = dict.reports.salesMargin.expenses;
  const b = dict.reports.salesMargin.bankRateDiff;

  const ids = report.kpis?.(params) ?? columns.filter((c) => c.align === "end").slice(0, 4).map((c) => c.id);
  const cards = ids.map((id) => columns.find((c) => c.id === id)).filter((c): c is Column<unknown> => !!c);
  // The comparison reads each card's figure the way its export does: the plain number.
  const figure = (column: Column<unknown>) => (row: unknown) => Number(column.exportValue?.(row, ctx) ?? Number.NaN);
  const previous = result.previous?.totals ?? undefined;

  const margin = (totals as { marginUsd?: string | null }).marginUsd ?? null;
  const net = expenses ? expenses.marginLessExpensesUsd(margin) : null;

  return (
    <SummaryStrip>
      {cards.map((column) => {
        const note = report.kpiNote?.(column.id, totals, params) ?? null;
        const delta = previous ? change(figure(column), totals, previous) : null;
        return (
          <SummaryItem
            key={column.id}
            label={column.header[ctx.locale]}
            value={column.cell(totals, ctx)}
            hint={
              note || delta ? (
                <span className="flex flex-wrap gap-x-2">
                  {note && <span>{note}</span>}
                  {delta && (
                    <span className={cn("tabular-nums", delta.amount > 0 && "text-success", delta.amount < 0 && "text-destructive")}>
                      {delta.amount > 0 ? "+" : ""}
                      {formatNumber(delta.amount, ctx.locale)}
                      {delta.pct !== null && ` (${delta.pct > 0 ? "+" : ""}${formatNumber(delta.pct, ctx.locale, { maximumFractionDigits: 1 })}%)`}
                    </span>
                  )}
                </span>
              ) : undefined
            }
          />
        );
      })}
      {expenses && (
        <>
          <SummaryItem
            label={t.card}
            value={formatMoney(expenses.totalUsd, "USD", ctx.locale)}
            hint={
              <span className="flex flex-col">
                <span>{t.entries.replace("{count}", String(expenses.rows.reduce((n, r) => n + r.count, 0)))}</span>
                {expenses.unmeasured > 0 && (
                  <span>{dict.reports.beforeAfter.unmeasuredExpenses.replace("{n}", String(expenses.unmeasured))}</span>
                )}
              </span>
            }
          />
          <SummaryItem
            label={t.netCard}
            value={net === null ? "—" : formatMoney(net, "USD", ctx.locale)}
            hint={
              <span className="flex flex-col">
                {expenses.unmeasured > 0 && (
                  <span>{dict.reports.beforeAfter.unmeasuredExpenses.replace("{n}", String(expenses.unmeasured))}</span>
                )}
                <InfoTooltip label={t.netCard}>{t.caveat}</InfoTooltip>
              </span>
            }
          />
        </>
      )}
      {bankRateDiff && (
        <SummaryItem
          label={b.card}
          value={formatMoney(bankRateDiff.totalUsd, "USD", ctx.locale)}
          hint={b.hint}
        />
      )}
    </SummaryStrip>
  );
}
