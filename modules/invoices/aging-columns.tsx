import type { Column } from "@/components/data-table/types";
import { decimalToNumber, formatMoney, formatNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { AgingExtra, AgingRow } from "./aging-report";
import type { ReportParams } from "@/modules/reports/types";

const header = (key: keyof typeof en.reports.aging.columns) => ({
  en: en.reports.aging.columns[key],
  ar: ar.reports.aging.columns[key],
});

/**
 * Buckets in the order money ages, left to right.
 *
 * Fixed, and the money columns are denominated in the CHOSEN currency rather
 * than the books' base: an aged balance is a position, and a position keeps its
 * own currency (R1).
 */
const BUCKETS = ["current", "d1to30", "d31to60", "d61to90", "d90plus"] as const;

export function agingColumns(params: ReportParams<AgingExtra>): Column<AgingRow>[] {
  const currency = params.extra.currency;

  return [
    {
      id: "label",
      header: header("label"),
      cell: (row) => row.label,
      exportValue: (row) => row.label,
    },
    ...BUCKETS.map((bucket) => ({
      id: bucket,
      header: header(bucket),
      align: "end" as const,
      cell: (row: AgingRow, { locale }: { locale: "en" | "ar" }) =>
        // A zero bucket prints as a zero, not a dash: unlike an unknown cost,
        // "nothing is this late" is a fact worth reading off the row.
        formatMoney(row[bucket], currency, locale),
      exportValue: (row: AgingRow) => decimalToNumber(row[bucket]),
      exportFormat: "money" as const,
    })),
    {
      id: "total",
      header: header("total"),
      align: "end",
      cell: (row, { locale }) => (
        <span className="font-medium">{formatMoney(row.total, currency, locale)}</span>
      ),
      exportValue: (row) => decimalToNumber(row.total),
      exportFormat: "money",
    },
    {
      id: "documents",
      header: header("documents"),
      align: "end",
      cell: (row, { locale }) => formatNumber(row.documents, locale),
      exportValue: (row) => row.documents,
      exportFormat: "number",
    },
  ];
}
