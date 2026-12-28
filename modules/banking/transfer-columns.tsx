import Link from "next/link";
import type { Column, DateContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { MoneyPair } from "@/components/ui/money-pair";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { TransferRow } from "./service";

const header = (key: keyof typeof en.banking.transfer.columns) => ({
  en: en.banking.transfer.columns[key],
  ar: ar.banking.transfer.columns[key],
});

function dateCell(d: Date, ctx: DateContext) {
  return <DateText value={d} ctx={ctx} />;
}

/** What a leg was worth when it moved, from the ledger row it wrote. */
const legWorth = (row: TransferRow, type: "TRANSFER_OUT" | "TRANSFER_IN") =>
  row.transactions.find((t) => t.type === type)?.amountDeltaMain?.abs() ?? null;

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
    cell: (row, ctx) => (
      <MoneyPair
        amount={row.fromAmount}
        currency={row.fromAccount.currency}
        main={legWorth(row, "TRANSFER_OUT")}
        ctx={ctx}
        lead="own"
        sign="−"
        className="text-destructive"
      />
    ),
  },
  {
    id: "received",
    header: header("received"),
    align: "end",
    cell: (row, ctx) => (
      <MoneyPair
        amount={row.toAmount}
        currency={row.toAccount.currency}
        main={legWorth(row, "TRANSFER_IN")}
        ctx={ctx}
        lead="own"
        sign="+"
        className="text-success"
      />
    ),
  },
  {
    id: "date",
    header: header("date"),
    cell: (row, { locale, calendar }) => (
      <span className="whitespace-nowrap text-muted-foreground">
        {dateCell(row.valueDate, { locale, calendar })}
      </span>
    ),
  },
];
