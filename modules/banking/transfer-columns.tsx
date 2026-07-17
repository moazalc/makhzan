import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { formatMoney } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { TransferRow } from "./service";

const header = (key: keyof typeof en.banking.transfer.columns) => ({
  en: en.banking.transfer.columns[key],
  ar: ar.banking.transfer.columns[key],
});

function dateCell(d: Date, locale: "en" | "ar") {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
  }).format(d);
}

export const transferColumns: Column<TransferRow>[] = [
  {
    id: "ref",
    header: header("ref"),
    sortable: true,
    cell: (row) => (
      <Link
        href={`/banking/transfers/${row.id}`}
        className="font-mono text-xs text-primary hover:underline"
      >
        {row.ref}
      </Link>
    ),
  },
  {
    id: "from",
    header: header("from"),
    cell: (row) => row.fromAccount.name,
  },
  {
    id: "to",
    header: header("to"),
    cell: (row) => row.toAccount.name,
  },
  {
    id: "amount",
    header: header("amount"),
    align: "end",
    cell: (row, { locale }) => (
      <span className="tabular-nums text-destructive">
        −{formatMoney(row.fromAmount, row.fromAccount.currency, locale)}
      </span>
    ),
  },
  {
    id: "received",
    header: header("received"),
    align: "end",
    cell: (row, { locale }) => (
      <span className="tabular-nums text-emerald-600 dark:text-emerald-500">
        +{formatMoney(row.toAmount, row.toAccount.currency, locale)}
      </span>
    ),
  },
  {
    id: "date",
    header: header("date"),
    cell: (row, { locale }) => (
      <span className="whitespace-nowrap text-muted-foreground">
        {dateCell(row.valueDate, locale)}
      </span>
    ),
  },
];
