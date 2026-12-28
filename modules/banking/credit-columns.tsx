import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { Badge } from "@/components/ui/badge";
import { worthInMain } from "@/lib/main-money";
import { MoneyPair } from "@/components/ui/money-pair";
import { decimalToNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { CreditBalanceRow } from "./service";

const header = (key: keyof typeof en.banking.credit.columns) => ({
  en: en.banking.credit.columns[key],
  ar: ar.banking.credit.columns[key],
});

const dirLabel = (v: CreditBalanceRow["direction"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).banking.credit.directions[v];

/**
 * Where a credit balance goes when you click it: the party's STATEMENT, not
 * their details. This list is one line per (party, currency, direction), and
 * the only useful next question about a line is "what is it made of" — which is
 * the statement tab, and nothing on the details tab answers.
 */
export const creditStatementHref = (counterpartyId: string) =>
  `/third-parties/${counterpartyId}?tab=statement`;

export const creditColumns: Column<CreditBalanceRow>[] = [
  {
    id: "counterparty",
    header: header("counterparty"),
    cell: (row) => (
      <Link
        href={creditStatementHref(row.counterparty.id)}
        className="font-medium hover:underline"
      >
        {row.counterparty.name}
      </Link>
    ),
    exportValue: (row) => row.counterparty.name,
  },
  {
    id: "direction",
    header: header("direction"),
    cell: (row, { locale }) => (
      <Badge variant={row.direction === "RECEIVABLE" ? "secondary" : "outline"}>
        {dirLabel(row.direction, locale)}
      </Badge>
    ),
    exportValue: (row, { locale }) => dirLabel(row.direction, locale),
  },
  {
    id: "currency",
    header: header("currency"),
    cell: (row) => <span className="font-mono text-xs">{row.currency}</span>,
    exportValue: (row) => row.currency,
  },
  {
    id: "balance",
    header: header("balance"),
    align: "end",
    cell: (row, ctx) => (
      <MoneyPair
        amount={row.balance}
        currency={row.currency}
        main={worthInMain(row.balance, ctx.perMain[row.currency])}
        ctx={ctx}
        className={cn("font-medium", row.direction === "RECEIVABLE" ? "text-success" : "text-destructive")}
      />
    ),
    exportValue: (row) => decimalToNumber(row.balance),
    exportFormat: "money",
  },
];
