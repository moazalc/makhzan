import type { Column, DateContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { MoneyPair } from "@/components/ui/money-pair";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { AdvanceRow } from "./service";

const header = (key: keyof typeof en.banking.advance.columns) => ({
  en: en.banking.advance.columns[key],
  ar: ar.banking.advance.columns[key],
});

function dateCell(d: Date, ctx: DateContext) {
  return <DateText value={d} ctx={ctx} />;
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
    cell: (row, ctx) => (
      <MoneyPair amount={row.amount} currency={row.currency} main={row.amountMain} ctx={ctx} className="font-medium" />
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
    cell: (row, { locale, calendar }) => (
      <span className="whitespace-nowrap text-muted-foreground">{dateCell(row.date, { locale, calendar })}</span>
    ),
  },
];
