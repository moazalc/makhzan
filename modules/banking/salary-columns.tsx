import type { Column } from "@/components/data-table/types";
import { formatMoney } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { SalaryRow } from "./service";

const header = (key: keyof typeof en.banking.salary.columns) => ({
  en: en.banking.salary.columns[key],
  ar: ar.banking.salary.columns[key],
});

function dateCell(d: Date, locale: "en" | "ar") {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
  }).format(d);
}

export const salaryColumns: Column<SalaryRow>[] = [
  {
    id: "ref",
    header: header("ref"),
    sortable: true,
    cell: (row) => <span className="font-mono text-xs">{row.ref}</span>,
  },
  {
    id: "payee",
    header: header("payee"),
    cell: (row) => <span className="font-medium">{row.payeeName}</span>,
  },
  {
    id: "period",
    header: header("period"),
    cell: (row) =>
      row.period ? (
        <span className="font-mono text-xs">{row.period}</span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    id: "account",
    header: header("account"),
    cell: (row) => row.account.name,
  },
  {
    id: "amount",
    header: header("amount"),
    sortable: true,
    align: "end",
    cell: (row, { locale }) => (
      <span className="tabular-nums font-medium">
        {formatMoney(row.amount, row.currency, locale)}
      </span>
    ),
  },
  {
    id: "date",
    header: header("date"),
    sortable: true,
    cell: (row, { locale }) => (
      <span className="whitespace-nowrap text-muted-foreground">
        {dateCell(row.date, locale)}
      </span>
    ),
  },
];
