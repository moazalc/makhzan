import type { Column } from "@/components/data-table/types";
import { decimalToNumber, formatDate, formatMoney, formatNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { SalesMarginRow, SalesMarginExtra } from "./reports";
import type { ReportParams } from "@/modules/reports/types";
import { resolveGrain } from "@/modules/reports/time-grain";

const header = (key: keyof typeof en.reports.salesMargin.columns) => ({
  en: en.reports.salesMargin.columns[key],
  ar: ar.reports.salesMargin.columns[key],
});

/**
 * A cell that must be able to say "not known".
 *
 * The em dash is doing real work: a blank margin means the cost behind it was
 * never recorded, and rendering 0 there would show a 100% margin on goods whose
 * cost is simply missing. The row's own `uncostedLines` is what the caveat line
 * counts, so the reader is told why the cell is empty rather than left to guess.
 */
const unknown = "—";

export function salesMarginColumns(
  params: ReportParams<SalesMarginExtra>,
  /** The measurement currency: every money column is a dollar figure. */
  currency: string,
): Column<SalesMarginRow>[] {
  const isPurchase = params.extra.direction === "purchase";
  const dimension = params.dimension;
  const byInvoice = dimension?.key === "invoice";

  const columns: Column<SalesMarginRow>[] = [
    {
      id: "label",
      // Named for what one row IS: an invoice, a customer, a week.
      header: leadHeader(params),
      cell: (row, { locale }) =>
        row.counter ? (
          <span className="inline-flex items-center gap-2">
            {row.label}
            <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning">
              {(locale === "ar" ? ar : en).reports.salesMargin.counterBadge}
            </span>
          </span>
        ) : row.document?.isReturn ? (
          <span className="inline-flex flex-col">
            <span>{row.label}</span>
            {row.document.credits && (
              <span className="text-xs font-normal text-muted-foreground">
                {returnOf(locale, row.document.credits)}
              </span>
            )}
          </span>
        ) : (
          row.label
        ),
      // A return names its invoice in the export too, where there is no link.
      exportValue: (row) => (row.document?.credits ? `${row.label} → ${row.document.credits}` : row.label),
    },
  ];

  // By invoice, each row is a document: say when and for whom.
  if (byInvoice) {
    columns.push(
      {
        id: "date",
        header: header("date"),
        cell: (row, { locale, calendar }) =>
          row.document ? formatDate(`${row.document.date}T12:00:00Z`, { locale, calendar }) : "",
        exportValue: (row) => row.document?.date ?? null,
      },
      {
        id: "party",
        header: isPurchase ? header("vendor") : header("customer"),
        cell: (row) => row.document?.party ?? "",
        exportValue: (row) => row.document?.party ?? null,
      },
    );
  }

  columns.push(
    {
      id: "revenueMain",
      header: isPurchase ? header("spend") : header("revenue"),
      align: "end",
      // Unknown — every document behind the row has no dollar rate — is a
      // dash, never a zero.
      cell: (row, { locale }) =>
        row.revenueMain === null ? unknown : formatMoney(row.revenueMain, currency, locale),
      exportValue: (row) => decimalToNumber(row.revenueMain),
      exportFormat: "money",
    },
  );

  // You do not earn margin on a supplier, so the purchase side simply has no
  // cost columns rather than columns full of dashes.
  if (!isPurchase) {
    columns.push(
      {
        id: "cogsMain",
        header: header("cogs"),
        align: "end",
        cell: (row, { locale }) =>
          row.cogsMain === null ? unknown : formatMoney(row.cogsMain, currency, locale),
        exportValue: (row) => decimalToNumber(row.cogsMain),
        exportFormat: "money",
      },
      {
        id: "marginMain",
        header: header("margin"),
        align: "end",
        cell: (row, { locale }) =>
          row.marginMain === null ? unknown : formatMoney(row.marginMain, currency, locale),
        exportValue: (row) => decimalToNumber(row.marginMain),
        exportFormat: "money",
      },
      {
        id: "marginPctMain",
        header: header("marginPct"),
        align: "end",
        cell: (row, { locale }) =>
          row.marginPctMain === null ? unknown : `${formatNumber(row.marginPctMain, locale)}%`,
        exportValue: (row) => decimalToNumber(row.marginPctMain),
        exportFormat: "number",
      },
    );
  }

  columns.push({
    id: "quantity",
    header: header("quantity"),
    align: "end",
    cell: (row, { locale }) => formatNumber(row.quantity, locale, { maximumFractionDigits: 3 }),
    exportValue: (row) => decimalToNumber(row.quantity),
    exportFormat: "number",
  });

  // A count of documents is always 1 on a row that IS a document.
  if (!byInvoice) {
    columns.push({
      id: "documents",
      header: header("documents"),
      align: "end",
      cell: (row, { locale }) => formatNumber(row.documents, locale),
      exportValue: (row) => row.documents,
      exportFormat: "number",
    });
  }

  return columns;
}

function leadHeader(params: ReportParams<SalesMarginExtra>) {
  const key = params.dimension?.key;
  if (key === "invoice") return header("invoice");
  if (key === "party") return params.extra.direction === "purchase" ? header("vendor") : header("customer");
  if (key === "product") return header("product");
  if (key === "manufacturer") return header("brand");
  if (key === "time") return header(resolveGrain(params.extra.grain, params.period));
  return header("label");
}

const returnOf = (locale: "en" | "ar", ref: string) =>
  (locale === "ar" ? ar : en).reports.salesMargin.columns.returnOf.replace("{ref}", ref);
