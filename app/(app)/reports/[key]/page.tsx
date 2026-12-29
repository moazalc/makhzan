import Link from "next/link";
import { getCellContext } from "@/components/data-table/context";
import { notFound } from "next/navigation";
import { Printer } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { Page, PageHeader } from "@/components/layout/page";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";
import { DataTable } from "@/components/data-table/data-table";
import { getReport } from "@/modules/reports/registry";
import { reportQuery } from "@/modules/reports/engine";
import { resolveReport, runReport, toSearch } from "@/modules/reports/resolve";
import { parseReportTable, REPORT_PAGE_SIZES, sortReportRows } from "@/modules/reports/table";
import { ParameterBar } from "@/components/reports/parameter-bar";
import { ReportCards } from "@/components/reports/report-cards";
import { ReportTabs, GrainSwitch } from "@/components/reports/report-tabs";
import { SavedViewsMenu } from "@/components/reports/saved-views-menu";
import { CoverageNote, PositionNotes } from "@/components/reports/coverage-note";
import { UnmeasuredNote } from "@/components/reports/unmeasured-note";
import { comparisonColumns } from "@/components/reports/comparison-columns";
import { ReportChart } from "@/components/reports/report-chart";
import { chartDataFor } from "@/modules/reports/chart-data";
import { listSavedViews } from "@/modules/reports/saved-views";
import { runExpenseSummary } from "@/modules/banking/reports";
import { getCurrencies } from "@/lib/fx";
import { booksAreOn, runExchangeTotal } from "@/modules/books/exchange-report";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import type { CellContext, Column } from "@/components/data-table/types";
import type { ReportParams } from "@/modules/reports/types";

// ---------------------------------------------------------------------------
// ONE page that renders any report in the registry.
//
// Not a page per report, which is the failure this module exists to prevent:
// six pages in a folder called reports, one of which thinks "this month" runs to
// the 31st, another to the last 30 days, and a third quietly counting drafts.
//
// The report supplies its numbers and its columns. Everything else on the
// screen — the bar, the cards, the tabs, the filters, the table with its search,
// columns and export, the drill-down — is the same code for every report, so a
// new report cannot get any of them subtly wrong.
//
// Top to bottom it reads in the order a reader asks: which period, how much,
// broken down how, and then the rows.
// ---------------------------------------------------------------------------

type RouteProps = {
  params: Promise<{ key: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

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
  const raw = await searchParams;

  // URL → parameters (with filter options from the period's data) → numbers.
  // The export and the print sheet take this same path.
  const { params: parsed, filters } = await resolveReport(report, toSearch(raw));
  const result = await runReport(report, parsed);
  const ctx = await getCellContext();

  // The drill-down lives on the row itself: its first cell links into the
  // existing list with the filters applied, or straight to the invoice.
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
  // Every column with a plain value can be sorted — it sorts by that value.
  const sortable = (column: Column<unknown>): Column<unknown> =>
    column.exportValue ? { ...column, sortable: true } : column;
  const columns: Column<unknown>[] = [
    ...(linkedLead ? [linkedLead, ...rest] : []).map(sortable),
    // A comparison adds one change column per headline measure, from the same
    // declaration the chart reads — a measure cannot be on one and not the other.
    ...(result.previous
      ? comparisonColumns(report, parsed as ReportParams<Record<string, unknown>>, result.previous.rows)
      : []),
  ];

  const table = parseReportTable(raw, columns);
  const sorted = sortReportRows(result.rows, columns, table.sort);
  const start = (table.page - 1) * table.pageSize;

  // Expenses beside margin, when the report is the margin one and the viewer
  // may see expenses at all — as two more cards, not a box at the bottom.
  const expenses =
    report.key === "sales-margin" &&
    (parsed.extra as { direction?: string }).direction !== "purchase" &&
    can(await getCurrentUser(), "expenses:manage")
      ? await runExpenseSummary(parsed.period)
      : null;
  // What the currencies themselves gained or lost, beside the profit it is not part of.
  const gain =
    report.key === "sales-margin" &&
    (parsed.extra as { direction?: string }).direction !== "purchase" &&
    can(await getCurrentUser(), "banking:read")
      ? await runExchangeTotal(parsed.period)
      : null;
  const exchangeQuery = new URLSearchParams(
    ["period", "from", "to"].flatMap((k) => (parsed.search.get(k) ? [[k, parsed.search.get(k)!]] : [])),
  );
  const exchange = gain === null ? null : { gain, href: `/reports/exchange-gain-loss?${exchangeQuery}` };

  const chart = chartDataFor(
    report,
    parsed as ReportParams<Record<string, unknown>>,
    result.rows,
    locale,
  );
  const help = report.help?.(parsed) ?? null;
  const currency = String(parsed.extra.currency ?? parsed.measureCurrency);
  const query = reportQuery(report, parsed).toString();
  const grain = report.dimensions?.some((d) => d.key === "time") && parsed.dimension?.key === "time"
    ? (parsed.extra as { grain?: string }).grain ?? "auto"
    : null;

  return (
    <Page width="full">
      <PageHeader
        title={report.title[locale]}
        subtitle={[
          report.compare ? parsed.period.label[locale] : null,
          // A position names the currency it is reported in; anything else is
          // measured in dollars.
          currency,
          dict.reports.rowsShown.replace("{count}", String(result.meta.rowCount)),
        ]
          .filter(Boolean)
          .join(" · ")}
        badge={
          help ? (
            <InfoTooltip label={help[0][locale]} tone="help">
              {help.map((paragraph, index) => (
                <p key={index} className={index === 0 ? "font-medium" : undefined}>
                  {paragraph[locale]}
                </p>
              ))}
            </InfoTooltip>
          ) : undefined
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SavedViewsMenu reportKey={report.key} views={await listSavedViews(report.key)} currentQuery={query} />
            <Link
              href={`/reports/${report.key}/print${query ? `?${query}` : ""}`}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              <Printer aria-hidden />
              {dict.invoices.print.print}
            </Link>
          </div>
        }
      />

      <ParameterBar
        report={report}
        params={parsed as ReportParams<Record<string, unknown>>}
        locale={locale}
        currencies={await getCurrencies()}
      />

      <ReportCards
        report={report}
        params={parsed as ReportParams<Record<string, unknown>>}
        columns={columns}
        result={result}
        expenses={expenses}
        exchange={exchange}
        ctx={ctx}
      />

      {report.key === "exchange-gain-loss" && !(await booksAreOn()) && (
        <p role="note" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          {dict.reports.exchange.booksOff}
        </p>
      )}

      <CoverageNote coverage={result.meta.coverage} locale={locale} />

      <UnmeasuredNote unmeasured={result.meta.unmeasured} locale={locale} />

      <PositionNotes
        meta={result.meta}
        currency={currency}
        locale={locale}
      />

      <ReportTabs report={report} params={parsed as ReportParams<Record<string, unknown>>} locale={locale} />

      {result.asides?.map((aside) => (
        <Aside key={aside.label.en} label={aside.label[locale]} columns={columns} row={aside.row} ctx={ctx} />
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

      <DataTable
        columns={columns}
        rows={sorted.slice(start, start + table.pageSize)}
        total={sorted.length}
        page={table.page}
        pageSize={table.pageSize}
        pageSizeOptions={[...REPORT_PAGE_SIZES]}
        sort={table.sort}
        searchValue={parsed.q}
        getRowId={(row) => report.rowId?.(row) ?? String(row)}
        filters={filters}
        export={{ resource: `report-${report.key}` }}
        toolbar={
          grain ? (
            <GrainSwitch
              report={report}
              params={parsed as ReportParams<Record<string, unknown>>}
              grain={grain}
              locale={locale}
            />
          ) : undefined
        }
        totals={
          result.totals != null
            ? Object.fromEntries(
                columns.map((column, index) => [
                  column.id,
                  index === 0 ? dict.reports.totals : column.cell(result.totals, ctx),
                ]),
              )
            : undefined
        }
      />
    </Page>
  );
}

/**
 * A row shown beside the table rather than inside it, for a report that
 * declares one. (Sales & margin's counter customer is now a marked table row.)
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
