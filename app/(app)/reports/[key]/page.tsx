import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";
import { StaticTable, StaticTableFootCell } from "@/components/data-table/static-table";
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
import type { AnyReport, ReportParams, ReportResult } from "@/modules/reports/types";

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
      baseCurrency: settings.baseCurrency,
    },
    new Date(),
  );

  const result: ReportResult<unknown> = await report.run(parsed);
  const ctx: CellContext = { locale, calendar: await getCalendar() };

  // A comparison adds one change column per measure the report already declares
  // as headline — so a new measure cannot appear on the chart and go missing
  // from the comparison.
  const columns: Column<unknown>[] = [
    ...report.columns(parsed),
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

      <DrillHint report={report} params={parsed} result={result} locale={locale} />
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
 * The drill-down, offered as links under the table.
 *
 * Into the EXISTING list page with filters pre-applied — never a detail view of
 * this module's own. "Which invoices make up this customer's 40,000?" is
 * answered by /invoices, which already paginates, already exports and already
 * knows what an invoice looks like.
 */
function DrillHint({
  report,
  params,
  result,
  locale,
}: {
  report: AnyReport;
  params: ReportParams<unknown>;
  result: ReportResult<unknown>;
  locale: "en" | "ar";
}) {
  if (!report.drillTo || result.rows.length === 0) return null;

  const links = result.rows
    .slice(0, 10)
    .map((row) => ({ row, href: report.drillTo!(row, params) }))
    .filter((entry): entry is { row: unknown; href: string } => !!entry.href);

  if (links.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">
        {locale === "ar" ? "التفاصيل:" : "Details:"}
      </span>
      {links.map(({ row, href }) => (
        <Link
          key={href}
          href={href}
          className="rounded-md border px-2 py-1 text-xs hover:bg-accent"
        >
          {report.rowLabel?.(row) ?? ""}
        </Link>
      ))}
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
