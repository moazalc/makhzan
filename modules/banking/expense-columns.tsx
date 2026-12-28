import Link from "next/link";
import type { Column, DateContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { Badge } from "@/components/ui/badge";
import { MoneyPair } from "@/components/ui/money-pair";
import { decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { ExpenseRow } from "./service";

const header = (key: keyof typeof en.banking.expense.columns) => ({
  en: en.banking.expense.columns[key],
  ar: ar.banking.expense.columns[key],
});

const statusLabel = (s: ExpenseRow["status"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).banking.expense.status[s];

// UNPAID stands out (needs action); PARTIAL is in-progress; PAID is settled.
const statusVariant: Record<ExpenseRow["status"], "destructive" | "outline" | "secondary"> = {
  UNPAID: "destructive",
  PARTIAL: "outline",
  PAID: "secondary",
};

function dateCell(d: Date, ctx: DateContext) {
  return <DateText value={d} ctx={ctx} />;
}

export const expenseColumns: Column<ExpenseRow>[] = [
  {
    id: "ref",
    header: header("ref"),
    sortable: true,
    cell: (row) => (
      <Link
        href={`/banking/expenses/${row.id}`}
        className="font-mono text-xs text-primary hover:underline"
      >
        {row.ref}
      </Link>
    ),
    exportValue: (row) => row.ref,
  },
  {
    id: "category",
    header: header("category"),
    cell: (row, { locale }) =>
      locale === "ar" ? row.category.name : row.category.nameEn ?? row.category.name,
    exportValue: (row, { locale }) =>
      locale === "ar" ? row.category.name : row.category.nameEn ?? row.category.name,
  },
  {
    id: "account",
    header: header("account"),
    cell: (row) => row.account?.name ?? <span className="text-muted-foreground">—</span>,
    exportValue: (row) => row.account?.name ?? null,
  },
  {
    id: "amount",
    header: header("amount"),
    sortable: true,
    align: "end",
    cell: (row, ctx) => (
      <MoneyPair amount={row.amount} currency={row.currency} main={row.amountMain} ctx={ctx} className="font-medium" />
    ),
    exportValue: (row) => decimalToNumber(row.amount),
    exportFormat: "money",
  },
  {
    id: "status",
    header: header("status"),
    cell: (row, { locale }) => (
      <Badge variant={statusVariant[row.status]} className="text-[10px]">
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
