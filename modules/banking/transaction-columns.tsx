import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { formatMoney, decimalToNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { LedgerRow } from "./service";

const header = (key: keyof typeof en.banking.txn.columns) => ({
  en: en.banking.txn.columns[key],
  ar: ar.banking.txn.columns[key],
});

const typeLabel = (v: LedgerRow["type"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).banking.txnType[v];

function dateCell(d: Date, locale: "en" | "ar") {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
  }).format(d);
}

// `showAccount` on the all-accounts ledger; hidden on a single account's tab.
export function transactionColumns({
  showAccount = true,
}: { showAccount?: boolean } = {}): Column<LedgerRow>[] {
  const cols: Column<LedgerRow>[] = [
    {
      // The voucher number. It leads the row because it is the only column a
      // reader can match against a piece of paper in their hand.
      id: "ref",
      header: header("ref"),
      cell: (row) => (
        <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">
          {row.ref ?? "—"}
        </span>
      ),
      exportValue: (row) => row.ref,
    },
    {
      id: "valueDate",
      header: header("date"),
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap text-muted-foreground">
          {dateCell(row.valueDate, locale)}
        </span>
      ),
      exportValue: (row) => row.valueDate,
      exportFormat: "date",
    },
    {
      id: "type",
      header: header("type"),
      cell: (row, { locale }) => typeLabel(row.type, locale),
      exportValue: (row, { locale }) => typeLabel(row.type, locale),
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
      exportValue: (row) => row.account.name,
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
      exportValue: (row) => row.counterparty?.name ?? row.description,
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
              positive ? "text-success" : "text-destructive",
            )}
          >
            {positive ? "+" : "−"}
            {formatMoney(row.amountDelta.abs(), row.account.currency, locale)}
          </span>
        );
      },
      // Signed, like the ledger itself: the sign IS the direction of the move.
      exportValue: (row) => decimalToNumber(row.amountDelta),
      exportFormat: "money",
    },
    {
      // The running balance, accumulated in valueDate order over the whole
      // account at read time. NOT the stored `balanceAfter` — that is an
      // insertion-order value and is wrong the moment a row is backdated
      // (spec §3.6, and see modules/banking/running-balance.ts).
      id: "balance",
      header: header("balance"),
      align: "end",
      cell: (row, { locale }) => (
        <span className="tabular-nums text-muted-foreground">
          {formatMoney(row.runningBalance, row.account.currency, locale)}
        </span>
      ),
      exportValue: (row) => decimalToNumber(row.runningBalance),
      exportFormat: "money",
    },
    {
      // The voucher (سند قبض / سند صرف). Every ledger row can produce one, and
      // this table is the only place a transaction is reachable from — there is
      // no transaction detail page — so the link belongs here rather than on a
      // screen that does not exist. `from` carries the account so Back returns
      // to the tab it was clicked from.
      id: "voucher",
      header: { en: "", ar: "" },
      align: "end",
      // No `exportValue` — a link is not a spreadsheet cell, and that omission
      // is how a pure-UI column opts out of the export (see Column.exportValue).
      cell: (row, { locale }) => (
        <Link
          href={`/banking/transactions/${row.id}/voucher?from=${row.account.id}`}
          className="text-muted-foreground hover:text-foreground hover:underline whitespace-nowrap"
        >
          {(locale === "ar" ? ar : en).banking.voucher.action}
        </Link>
      ),
    },
  );

  return cols;
}
