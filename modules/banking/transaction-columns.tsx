import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { TransactionRow } from "./service";

const header = (key: keyof typeof en.banking.txn.columns) => ({
  en: en.banking.txn.columns[key],
  ar: ar.banking.txn.columns[key],
});

const typeLabel = (v: TransactionRow["type"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).banking.txnType[v];

function dateCell(d: Date, locale: "en" | "ar") {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
  }).format(d);
}

// `showAccount` on the all-accounts ledger; hidden on a single account's tab.
export function transactionColumns({
  showAccount = true,
}: { showAccount?: boolean } = {}): Column<TransactionRow>[] {
  const cols: Column<TransactionRow>[] = [
    {
      id: "valueDate",
      header: header("date"),
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap text-muted-foreground">
          {dateCell(row.valueDate, locale)}
        </span>
      ),
    },
    {
      id: "type",
      header: header("type"),
      cell: (row, { locale }) => typeLabel(row.type, locale),
    },
  ];

  if (showAccount) {
    cols.push({
      id: "account",
      header: header("account"),
      cell: (row) => (
        <Link href={`/banking/${row.account.id}`} className="hover:underline">
          {row.account.name}
        </Link>
      ),
    });
  }

  cols.push(
    {
      id: "counterparty",
      header: header("counterparty"),
      cell: (row) =>
        row.counterparty ? (
          <Link
            href={`/third-parties/${row.counterparty.id}`}
            className="hover:underline"
          >
            {row.counterparty.name}
          </Link>
        ) : (
          <span className="text-muted-foreground">{row.description ?? "—"}</span>
        ),
    },
    {
      id: "amount",
      header: header("amount"),
      align: "end",
      cell: (row, { locale }) => {
        const positive = row.amountDelta.greaterThanOrEqualTo(0);
        return (
          <span
            className={cn(
              "tabular-nums font-medium",
              positive ? "text-emerald-600 dark:text-emerald-500" : "text-destructive",
            )}
          >
            {positive ? "+" : "−"}
            {formatMoney(row.amountDelta.abs(), row.account.currency, locale)}
          </span>
        );
      },
    },
    {
      id: "balance",
      header: header("balance"),
      align: "end",
      cell: (row, { locale }) => (
        <span className="tabular-nums text-muted-foreground">
          {formatMoney(row.balanceAfter, row.account.currency, locale)}
        </span>
      ),
    },
  );

  return cols;
}
