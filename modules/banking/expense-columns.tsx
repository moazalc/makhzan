import type { Column } from "@/components/data-table/types";
import { Badge } from "@/components/ui/badge";
import { formatMoney } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { ExpenseRow } from "./service";

const header = (key: keyof typeof en.banking.expense.columns) => ({
  en: en.banking.expense.columns[key],
  ar: ar.banking.expense.columns[key],
});

const creditLabel = { en: en.banking.expense.creditBadge, ar: ar.banking.expense.creditBadge };

function dateCell(d: Date, locale: "en" | "ar") {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
  }).format(d);
}

export const expenseColumns: Column<ExpenseRow>[] = [
  {
    id: "ref",
    header: header("ref"),
    sortable: true,
    cell: (row) => <span className="font-mono text-xs">{row.ref}</span>,
  },
  {
    id: "category",
    header: header("category"),
    cell: (row, { locale }) =>
      (locale === "ar" ? row.category.name : row.category.nameEn ?? row.category.name),
  },
  {
    id: "vendor",
    header: header("vendor"),
    cell: (row) => row.vendor?.name ?? <span className="text-muted-foreground">—</span>,
  },
  {
    id: "account",
    header: header("account"),
    cell: (row, { locale }) =>
      row.onCredit ? (
        <Badge variant="outline" className="text-[10px]">
          {creditLabel[locale]}
        </Badge>
      ) : (
        row.account?.name ?? <span className="text-muted-foreground">—</span>
      ),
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
