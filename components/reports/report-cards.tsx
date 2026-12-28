import Link from "next/link";
import { Prisma } from "@/lib/generated/prisma/client";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import { formatMoney, formatNumber } from "@/lib/format";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { cn } from "@/lib/utils";
import type { CellContext, Column } from "@/components/data-table/types";
import type { ExpenseSummary } from "@/modules/banking/reports";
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
  exchange = null,
  ctx,
}: {
  report: AnyReportMeta;
  params: ReportParams<Record<string, unknown>>;
  columns: Column<unknown>[];
  result: ReportResult<unknown>;
  /** The period's recorded expenses, for viewers allowed to see them. */
  expenses: ExpenseSummary | null;
  /** The period's exchange gain or loss, and where its movements are listed. Null when there are no books to read it from. */
  exchange?: { gain: string; href: string } | null;
  ctx: CellContext;
}) {
  const totals = result.totals;
  if (totals == null) return null;
  const dict = await getDictionary(ctx.locale);
  const t = dict.reports.salesMargin.expenses;

  const ids = report.kpis?.(params) ?? columns.filter((c) => c.align === "end").slice(0, 4).map((c) => c.id);
  const cards = ids.map((id) => columns.find((c) => c.id === id)).filter((c): c is Column<unknown> => !!c);
  // The comparison reads each card's figure the way its export does: the plain number.
  const figure = (column: Column<unknown>) => (row: unknown) => Number(column.exportValue?.(row, ctx) ?? Number.NaN);
  const previous = result.previous?.totals ?? undefined;

  const margin = (totals as { marginMain?: string | null }).marginMain ?? null;
  const afterExchange =
    exchange && margin !== null ? new Prisma.Decimal(margin).plus(exchange.gain).toFixed(2) : margin;
  const net = expenses ? expenses.marginLessExpensesMain(afterExchange) : null;
  const main = (value: string) => formatMoney(value, params.measureCurrency, ctx.locale);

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
      {exchange && Number(exchange.gain) !== 0 && (
        <>
          <SummaryItem
            label={t.exchangeCard}
            value={
              <Link href={exchange.href} className="hover:underline">
                {main(exchange.gain)}
              </Link>
            }
            tone={Number(exchange.gain) < 0 ? "danger" : "success"}
          />
          <SummaryItem
            label={t.afterExchange}
            value={afterExchange === null ? "—" : main(afterExchange)}
            hint={<InfoTooltip label={t.afterExchange}>{t.afterExchangeHint}</InfoTooltip>}
          />
        </>
      )}
      {expenses && (
        <>
          <SummaryItem
            label={t.card}
            value={formatMoney(expenses.totalMain, params.measureCurrency, ctx.locale)}
            hint={
              <span className="flex flex-col">
                <span>{t.entries.replace("{count}", String(expenses.rows.reduce((n, r) => n + r.count, 0)))}</span>
                {expenses.unmeasured > 0 && (
                  <span>{t.unmeasured.replace("{n}", String(expenses.unmeasured))}</span>
                )}
              </span>
            }
          />
          <SummaryItem
            label={t.netCard}
            value={net === null ? "—" : formatMoney(net, params.measureCurrency, ctx.locale)}
            hint={
              <span className="flex flex-col">
                {expenses.unmeasured > 0 && (
                  <span>{t.unmeasured.replace("{n}", String(expenses.unmeasured))}</span>
                )}
                <InfoTooltip label={t.netCard}>{t.caveat}</InfoTooltip>
              </span>
            }
          />
        </>
      )}
    </SummaryStrip>
  );
}
