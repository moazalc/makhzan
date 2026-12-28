import Link from "next/link";
import type { Column, DateContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { Badge } from "@/components/ui/badge";
import { worthInMain } from "@/lib/main-money";
import { MoneyPair } from "@/components/ui/money-pair";
import { decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { LoanRow } from "./service";

const header = (key: keyof typeof en.banking.loan.columns) => ({
  en: en.banking.loan.columns[key],
  ar: ar.banking.loan.columns[key],
});

const dirLabel = (v: LoanRow["direction"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).banking.loan.directions[v];
const statusLabel = (v: LoanRow["status"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).banking.loan.loanStatus[v];

function dateCell(d: Date, ctx: DateContext) {
  return <DateText value={d} ctx={ctx} />;
}

export const loanColumns: Column<LoanRow>[] = [
  {
    id: "ref",
    header: header("ref"),
    sortable: true,
    cell: (row) => (
      <Link href={`/banking/loans/${row.id}`} className="font-mono text-xs hover:underline">
        {row.ref}
      </Link>
    ),
    exportValue: (row) => row.ref,
  },
  {
    id: "counterparty",
    header: header("counterparty"),
    cell: (row) => <span className="font-medium">{row.counterparty.name}</span>,
    exportValue: (row) => row.counterparty.name,
  },
  {
    id: "direction",
    header: header("direction"),
    cell: (row, { locale }) => (
      <span className="text-muted-foreground">{dirLabel(row.direction, locale)}</span>
    ),
    exportValue: (row, { locale }) => dirLabel(row.direction, locale),
  },
  {
    id: "principal",
    header: header("principal"),
    sortable: true,
    align: "end",
    cell: (row, ctx) => (
      <MoneyPair amount={row.principal} currency={row.currency} main={row.principalMain} ctx={ctx} />
    ),
    exportValue: (row) => decimalToNumber(row.principal),
    exportFormat: "money",
  },
  {
    id: "outstanding",
    header: header("outstanding"),
    align: "end",
    // Still owed, so it is worth what it would settle at today.
    cell: (row, ctx) => (
      <MoneyPair
        amount={row.outstanding}
        currency={row.currency}
        main={worthInMain(row.outstanding, ctx.perMain[row.currency])}
        ctx={ctx}
        className="font-medium"
      />
    ),
    exportValue: (row) => decimalToNumber(row.outstanding),
    exportFormat: "money",
  },
  {
    id: "status",
    header: header("status"),
    cell: (row, { locale }) => (
      <Badge variant={row.status === "OPEN" ? "secondary" : "outline"}>
        {statusLabel(row.status, locale)}
      </Badge>
    ),
    exportValue: (row, { locale }) => statusLabel(row.status, locale),
  },
  {
    id: "date",
    header: header("date"),
    sortable: true,
    cell: (row, { locale, calendar }) => (
      <span className="whitespace-nowrap text-muted-foreground">
        {dateCell(row.date, { locale, calendar })}
      </span>
    ),
    exportValue: (row) => row.date,
    exportFormat: "date",
  },
];
