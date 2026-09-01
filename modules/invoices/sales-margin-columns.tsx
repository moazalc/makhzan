import type { Column } from "@/components/data-table/types";
import { decimalToNumber, formatMoney, formatNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { SalesMarginRow, SalesMarginExtra } from "./reports";
import type { ReportParams } from "@/modules/reports/types";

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
  baseCurrency: string,
): Column<SalesMarginRow>[] {
  const isPurchase = params.extra.direction === "purchase";
  const dimension = params.dimension;

  const columns: Column<SalesMarginRow>[] = [
    {
      id: "label",
      // The grouped column takes the dimension's own name, so the same report
      // reads as "Customer" or "Product" without a second column definition.
      header: dimension?.label ?? header("label"),
      cell: (row) => row.label,
      exportValue: (row) => row.label,
    },
    {
      id: "revenueBase",
      header: isPurchase ? header("spend") : header("revenue"),
      align: "end",
      cell: (row, { locale }) => formatMoney(row.revenueBase, baseCurrency, locale),
      exportValue: (row) => decimalToNumber(row.revenueBase),
      exportFormat: "money",
    },
  ];

  // You do not earn margin on a supplier, so the purchase side simply has no
  // cost columns rather than columns full of dashes.
  if (!isPurchase) {
    columns.push(
      {
        id: "cogsBase",
        header: header("cogs"),
        align: "end",
        cell: (row, { locale }) =>
          row.cogsBase === null ? unknown : formatMoney(row.cogsBase, baseCurrency, locale),
        exportValue: (row) => decimalToNumber(row.cogsBase),
        exportFormat: "money",
      },
      {
        id: "marginBase",
        header: header("margin"),
        align: "end",
        cell: (row, { locale }) =>
          row.marginBase === null ? unknown : formatMoney(row.marginBase, baseCurrency, locale),
        exportValue: (row) => decimalToNumber(row.marginBase),
        exportFormat: "money",
      },
      {
        id: "marginPct",
        header: header("marginPct"),
        align: "end",
        cell: (row, { locale }) =>
          row.marginPct === null ? unknown : `${formatNumber(row.marginPct, locale)}%`,
        exportValue: (row) => decimalToNumber(row.marginPct),
        exportFormat: "number",
      },
    );
  }

  columns.push(
    {
      id: "quantity",
      header: header("quantity"),
      align: "end",
      cell: (row, { locale }) => formatNumber(row.quantity, locale, { maximumFractionDigits: 3 }),
      exportValue: (row) => decimalToNumber(row.quantity),
      exportFormat: "number",
    },
    {
      id: "documents",
      header: header("documents"),
      align: "end",
      cell: (row, { locale }) => formatNumber(row.documents, locale),
      exportValue: (row) => row.documents,
      exportFormat: "number",
    },
  );

  return columns;
}
