import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { Page, PageHeader } from "@/components/layout/page";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import { guardPage } from "@/lib/rbac/guard";
import { StaticTable, StaticTableFootCell } from "@/components/data-table/static-table";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { getSettings } from "@/modules/settings/service";
import { getReport } from "@/modules/reports/registry";
import { parseReportParams } from "@/modules/reports/engine";
import { ParameterBar } from "@/components/reports/parameter-bar";
import { CoverageNote, PositionNotes } from "@/components/reports/coverage-note";
import { comparisonColumns } from "@/components/reports/comparison-columns";
import { ExpensePanel } from "@/components/reports/expense-panel";
import { SavedViewsBar } from "@/components/reports/saved-views-bar";
import { ReportChart } from "@/components/reports/report-chart";
import { chartDataFor } from "@/modules/reports/chart-data";
import { listSavedViews } from "@/modules/reports/saved-views";
import { reportQuery } from "@/modules/reports/engine";
import { ReportActions } from "@/components/reports/report-actions";
import { runExpenseSummary } from "@/modules/banking/reports";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import type { CellContext, Column } from "@/components/data-table/types";
import type { ReportParams, ReportResult } from "@/modules/reports/types";

// ---------------------------------------------------------------------------
// ONE page that renders any report in the registry.
//
// Not a page per report, which is the failure this module exists to prevent:
// six pages in a folder called reports, one of which thinks "this month" runs to
// the 31st, another to the last 30 days, and a third quietly counting drafts.
//
// The report supplies its numbers and its columns. Everything else on the
// screen — the period picker, the dimension selector, the comparison, the
// caveat, the totals row, the drill-down — is the same code for every report,
// so a new report cannot get any of them subtly wrong.
// ---------------------------------------------------------------------------

type RouteProps = {
  params: Promise<{ key: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Next hands searchParams as a record; the engine speaks URLSearchParams. */
function toSearch(raw: Record<string, string | string[] | undefined>): URLSearchParams {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    for (const entry of Array.isArray(value) ? value : [value]) search.append(key, entry);
  }
  return search;
}

export default async function ReportPage({ params: route, searchParams }: RouteProps) {
  const { key } = await route;
  const report = getReport(key);
  // A key that is not in the catalogue is a 404, not an exception — old links
  // survive a report being renamed without a stack trace.
  if (!report) notFound();

  // Every permission the report needs, its own subject key and the `:read` of
  // each module it reaches into. `run` enforces the same set again: this only
  // makes the denial legible, the service is the boundary.
  await guardPage(...report.permissions);

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const settings = await getSettings();

  const parsed = parseReportParams(
    report,
    toSearch(await searchParams),
    {
      fiscalYearStartMonth: settings.fiscalYearStartMonth,
      timezone: settings.timezone,
      weekStartDay: settings.weekStartDay,
      baseCurrency: settings.baseCurrency,
    },
    new Date(),
  );

  const result: ReportResult<unknown> = await report.run(parsed);
  const ctx: CellContext = { locale, calendar: await getCalendar() };

  // A comparison adds one change column per measure the report already declares
  // as headline — so a new measure cannot appear on the chart and go missing
  // from the comparison.
  // The drill-down lives on the row itself: its first cell links into the
  // existing list with the filters applied. It used to be a "Details:" row of
  // chips under the table, for the first ten rows only.
  const own = report.columns(parsed);
  const drill = report.drillTo
    ? (row: unknown) => report.drillTo!(row, parsed as ReportParams<unknown>)
    : null;
  const [lead, ...rest] = own;
  const linkedLead: Column<unknown> | undefined =
    lead && drill
      ? {
          ...lead,
          cell: (row, cellCtx) => {
            const href = drill(row);
            const body = lead.cell(row, cellCtx);
            return href ? (
              <Link href={href} className="font-medium hover:underline">
                {body}
              </Link>
            ) : (
              body
            );
          },
        }
      : lead;
  const columns: Column<unknown>[] = [
    ...(linkedLead ? [linkedLead, ...rest] : []),
    ...(result.previous
      ? comparisonColumns(
          report,
          parsed as ReportParams<Record<string, unknown>>,
          result.previous.rows,
        )
      : []),
  ];

  // Expenses beside margin, when the report is the margin one and the viewer
  // may see expenses at all. Guarded rather than assumed: this is the one place
  // the reports module reads a second module's figures onto the same screen.
  const expenses =
    report.key === "sales-margin" && can(await getCurrentUser(), "expenses:manage")
      ? await runExpenseSummary(parsed.period)
      : null;

  const chart = chartDataFor(
    report,
    parsed as ReportParams<Record<string, unknown>>,
    result.rows,
    locale,
  );

  return (
    <Page width="full">
      <PageHeader
        title={report.title[locale]}
        subtitle={`${report.description[locale]} · ${parsed.period.label[locale]}`}
        badge={
          // Only where a profit column exists: the purchase direction has none.
          report.key === "sales-margin" &&
          (parsed.extra as { direction?: string }).direction !== "purchase" ? (
            <ProfitHelp help={dict.reports.salesMargin.profitHelp} />
          ) : undefined
        }
      />

      <ReportActions reportKey={report.key} query={reportQuery(report, parsed).toString()} locale={locale} />

      <SavedViewsBar
        reportKey={report.key}
        views={await listSavedViews(report.key)}
        // The CANONICAL spelling of the current state, not the raw address
        // bar: two links to the same view that spell themselves differently
        // would save as two views, which is exactly the signal this list
        // exists to carry.
        currentQuery={reportQuery(report, parsed).toString()}
        locale={locale}
      />

      <ParameterBar
        report={report}
        params={parsed as ReportParams<Record<string, unknown>>}
        locale={locale}
      />

      <CoverageNote coverage={result.meta.coverage} locale={locale} />

      <PositionNotes
        meta={result.meta}
        currency={String(parsed.extra.currency ?? parsed.baseCurrency)}
        locale={locale}
      />

      {/* The period's totals, read before the chart — the figure most people
          open a report for sat on the last line of the table. Only the
          report's own measures; the comparison's change columns stay below. */}
      {result.totals != null && (
        <SummaryStrip>
          {rest
            .filter((column) => column.align === "end")
            .slice(0, 4)
            .map((column) => (
              <SummaryItem
                key={column.id}
                label={column.header[locale]}
                value={column.cell(result.totals, ctx)}
              />
            ))}
        </SummaryStrip>
      )}

      {result.asides?.map((aside) => (
        <Aside
          key={aside.label.en}
          label={aside.label[locale]}
          columns={columns}
          row={aside.row}
          ctx={ctx}
        />
      ))}

      {chart.kind !== "none" && (
        <ReportChart
          kind={chart.kind as Exclude<typeof chart.kind, "none">}
          points={chart.points}
          series={chart.series}
          // Flipped here rather than by CSS: Recharts computes SVG
          // coordinates, which no logical property can reverse.
          rtl={locale === "ar"}
          locale={locale}
        />
      )}

      <StaticTable
        columns={columns}
        rows={result.rows}
        getRowId={(row) => report.rowId?.(row) ?? String(row)}
        emptyLabel={dict.reports.empty_rows}
        footer={
          result.totals ? (
            <tr>
              {columns.map((column, index) => (
                <StaticTableFootCell key={column.id} align={column.align} emphasis>
                  {index === 0 ? dict.reports.totals : column.cell(result.totals, ctx)}
                </StaticTableFootCell>
              ))}
            </tr>
          ) : null
        }
      />

      {expenses && (
        <ExpensePanel
          summary={expenses}
          marginBase={marginOf(result)}
          locale={locale}
        />
      )}

    </Page>
  );
}

/**
 * A row shown beside the table rather than inside it.
 *
 * Counter sales are the case this exists for: one shared walk-in customer
 * carrying the whole till, which ranked among named customers sits on top of
 * every one of them and makes the ranking — the only reason to group by party —
 * useless. It is a real number, so it stays visible and stays in the total.
 */
function Aside({
  label,
  columns,
  row,
  ctx,
}: {
  label: string;
  columns: Column<unknown>[];
  row: unknown;
  ctx: CellContext;
}) {
  return (
    <div className="rounded-lg border border-dashed bg-muted/40 px-4 py-3">
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <dl className="flex flex-wrap gap-x-8 gap-y-2">
        {columns.slice(1).map((column) => (
          <div key={column.id} className="flex flex-col">
            <dt className="text-xs text-muted-foreground">{column.header[ctx.locale]}</dt>
            <dd className="text-sm font-medium tabular-nums">{column.cell(row, ctx)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * The period's gross margin, off the totals row.
 *
 * Null when the report could not compute one — which the expense panel then
 * refuses to net against, rather than subtracting expenses from an unknown and
 * printing the result as if it meant something.
 */
function marginOf(result: ReportResult<unknown>): string | null {
  const totals = result.totals as { marginBase?: string | null } | null | undefined;
  return totals?.marginBase ?? null;
}

/** The ⓘ beside the sales-and-margin title: when profit appears, and what "—" means. */
function ProfitHelp({
  help,
}: {
  help: { title: string; issued: string; cost: string; returns: string; dash: string };
}) {
  return (
    <InfoTooltip label={help.title}>
      <p className="font-medium">{help.title}</p>
      <p>{help.issued}</p>
      <p>{help.cost}</p>
      <p>{help.returns}</p>
      <p>{help.dash}</p>
    </InfoTooltip>
  );
}
