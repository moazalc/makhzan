import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { Badge } from "@/components/ui/badge";
import { formatMoney } from "@/lib/format";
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

function dateCell(d: Date, locale: "en" | "ar") {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
  }).format(d);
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
  },
  {
    id: "counterparty",
    header: header("counterparty"),
    cell: (row) => <span className="font-medium">{row.counterparty.name}</span>,
  },
  {
    id: "direction",
    header: header("direction"),
    cell: (row, { locale }) => (
      <span className="text-muted-foreground">{dirLabel(row.direction, locale)}</span>
    ),
  },
  {
    id: "principal",
    header: header("principal"),
    sortable: true,
    align: "end",
    cell: (row, { locale }) => (
      <span className="tabular-nums">{formatMoney(row.principal, row.currency, locale)}</span>
    ),
  },
  {
    id: "outstanding",
    header: header("outstanding"),
    align: "end",
    cell: (row, { locale }) => (
      <span className="tabular-nums font-medium">
        {formatMoney(row.outstanding, row.currency, locale)}
      </span>
    ),
  },
  {
    id: "status",
    header: header("status"),
    cell: (row, { locale }) => (
      <Badge variant={row.status === "OPEN" ? "secondary" : "outline"}>
        {statusLabel(row.status, locale)}
      </Badge>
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
