import type { Column } from "@/components/data-table/types";
import { formatMoney } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { AdvanceRow } from "./service";

const header = (key: keyof typeof en.banking.advance.columns) => ({
  en: en.banking.advance.columns[key],
  ar: ar.banking.advance.columns[key],
});

function dateCell(d: Date, locale: "en" | "ar") {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { dateStyle: "medium" }).format(d);
}

export const advanceColumns: Column<AdvanceRow>[] = [
  {
    id: "ref",
    header: header("ref"),
    cell: (row) => <span className="font-mono text-xs">{row.ref}</span>,
  },
  {
    id: "amount",
    header: header("amount"),
    align: "end",
    cell: (row, { locale }) => (
      <span className="tabular-nums font-medium">
        {formatMoney(row.amount, row.currency, locale)}
      </span>
    ),
  },
  {
    id: "account",
    header: header("account"),
    cell: (row) => row.account.name,
  },
  {
    id: "date",
    header: header("date"),
    cell: (row, { locale }) => (
      <span className="whitespace-nowrap text-muted-foreground">{dateCell(row.date, locale)}</span>
    ),
  },
];
