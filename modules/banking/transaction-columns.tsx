import Link from "next/link";
import { Paperclip } from "lucide-react";
import type { Column, DateContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { MoneyPair } from "@/components/ui/money-pair";
import { formatMoney, decimalToNumber } from "@/lib/format";
import { quoteRate } from "@/lib/cross-rate";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { TxnReverseButton } from "./components/txn-reverse-button";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { LedgerRow } from "./service";

const header = (key: keyof typeof en.banking.txn.columns) => ({
  en: en.banking.txn.columns[key],
  ar: ar.banking.txn.columns[key],
});

const typeLabel = (v: LedgerRow["type"], locale: "en" | "ar") =>
  (locale === "ar" ? ar : en).banking.txnType[v];

function dateCell(d: Date, ctx: DateContext) {
  return <DateText value={d} ctx={ctx} />;
}

/** "Bank 1 USD = 7.5 LYD": the rate this movement was at, and which one, if it was one on file. */
function usedRate(row: LedgerRow, { locale, mainCurrency }: { locale: "en" | "ar"; mainCurrency: string }) {
  if (!row.rateToMain || row.account.currency === mainCurrency) return null;
  const t = (locale === "ar" ? ar : en).money.rates;
  const name = row.rateType && t[row.rateType === "BANK" ? "typeBank" : "typeCash"];
  // Isolated, so Arabic around it does not turn the equation round.
  const said = `\u2066${quoteRate(row.account.currency, mainCurrency, Number(row.rateToMain), locale)}\u2069`;
  return name ? `${name} ${said}` : said;
}

// What the money gained or lost between arriving and leaving on this movement.
const gainColumn: Column<LedgerRow> = {
  id: "gain",
  header: header("gain"),
  align: "end",
  cell: (row, { locale, mainCurrency }) => {
    const gain = row.fxGainLossMain;
    if (!gain || gain.isZero()) return <span className="text-muted-foreground">—</span>;
    return (
      <span className={cn("whitespace-nowrap tabular-nums", gain.isPositive() ? "text-success" : "text-destructive")}>
        {formatMoney(gain, mainCurrency, locale)}
      </span>
    );
  },
  exportValue: (row) => decimalToNumber(row.fxGainLossMain),
  exportFormat: "money",
};

// `showAccount` on the all-accounts ledger; hidden on a single account's tab.
export function transactionColumns({
  showAccount = true,
  showGain = true,
  canReverse = false,
}: { showAccount?: boolean; showGain?: boolean; canReverse?: boolean } = {}): Column<LedgerRow>[] {
  const cols: Column<LedgerRow>[] = [
    {
      // The voucher number. It leads the row because it is the only column a
      // reader can match against a piece of paper in their hand.
      id: "ref",
      header: header("ref"),
      // The paperclip rides on the voucher number rather than taking a column
      // of its own: it qualifies THIS handle ("the paper for RV-0142 is on
      // file"), and a dedicated column would be empty on almost every row.
      // It opens the newest file (the bank slip) in a new tab; the rest are on
      // the Documents tab.
      cell: (row, { locale }) => (
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="font-mono text-xs text-muted-foreground">
            {row.ref ?? "—"}
          </span>
          {row.documentCount > 0 && row.latestDocumentId && (
            <a
              href={`/api/files/${row.latestDocumentId}`}
              target="_blank"
              rel="noopener"
              className="inline-flex items-center gap-0.5 rounded text-muted-foreground hover:text-foreground"
              title={(locale === "ar" ? ar : en).thirdParties.statement.columns.documents.replace(
                "{count}",
                String(row.documentCount),
              )}
            >
              <Paperclip className="size-3.5" />
              {row.documentCount > 1 && (
                <span className="text-[10px] tabular-nums">{row.documentCount}</span>
              )}
            </a>
          )}
        </span>
      ),
      exportValue: (row) => row.ref,
    },
    {
      // The OTHER side's number, immediately after our own. Adjacent on purpose:
      // the two are read together when reconciling against a statement, and
      // seeing them side by side is what stops anyone reading one as the other.
      id: "externalRef",
      header: header("externalRef"),
      cell: (row) => (
        <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">
          {row.externalRef ?? "—"}
        </span>
      ),
      exportValue: (row) => row.externalRef,
    },
    {
      id: "valueDate",
      header: header("date"),
      cell: (row, { locale, calendar }) => (
        <span className="whitespace-nowrap text-muted-foreground">
          {dateCell(row.valueDate, { locale, calendar })}
        </span>
      ),
      exportValue: (row) => row.valueDate,
      exportFormat: "date",
    },
    {
      id: "type",
      header: header("type"),
      cell: (row, { locale }) => {
        const t = (locale === "ar" ? ar : en).banking.manual;
        return (
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span className={cn(row.reversedBy && "text-muted-foreground line-through")}>
              {typeLabel(row.type, locale)}
            </span>
            {/* How much of this balance was asserted rather than earned has to
                be visible at a glance (spec §4.8). */}
            {row.sourceType === "MANUAL" && <Badge variant="secondary">{t.badge}</Badge>}
            {row.reversedBy && <Badge variant="outline">{t.reversed}</Badge>}
            {row.reversalOf && (
              <Badge variant="outline">
                {t.reversalOf.replace("{ref}", row.reversalOf.ref ?? "—")}
              </Badge>
            )}
          </span>
        );
      },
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
      cell: (row, ctx) => {
        const positive = row.amountDelta.greaterThanOrEqualTo(0);
        return (
          <MoneyPair
            amount={row.amountDelta.abs()}
            currency={row.account.currency}
            main={row.amountDeltaMain?.abs() ?? null}
            ctx={ctx}
            lead="own"
            sign={positive ? "+" : "−"}
            rate={usedRate(row, ctx)}
            className={cn("font-medium", positive ? "text-success" : "text-destructive")}
          />
        );
      },
      // Signed, like the ledger itself: the sign IS the direction of the move.
      exportValue: (row) => decimalToNumber(row.amountDelta),
      exportFormat: "money",
    },
    ...(showGain ? [gainColumn] : []),
    {
      // The running balance, accumulated in valueDate order over the whole
      // account at read time. NOT the stored `balanceAfter` — that is an
      // insertion-order value and is wrong the moment a row is backdated
      // (spec §3.6, and see modules/banking/running-balance.ts).
      id: "balance",
      header: header("balance"),
      align: "end",
      // The account's own currency only: a running balance is built over many
      // days' rates. What it is worth today is stated once, on the page's Balance.
      cell: (row, { locale }) => (
        <span data-money="own" className="tabular-nums text-muted-foreground">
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
      cell: (row, { locale }) => {
        // §4.9.4, mirrored client-side: only a manual row that is neither a
        // reversal nor already reversed offers the action. The server enforces
        // the same, so this is presentation, not the check.
        const reversible =
          canReverse && row.sourceType === "MANUAL" && !row.reversalOfId && !row.reversedBy;
        return (
          <span className="inline-flex items-center gap-2 whitespace-nowrap">
            <Link
              href={`/banking/transactions/${row.id}/voucher?from=${row.account.id}`}
              className="text-muted-foreground hover:text-foreground hover:underline"
            >
              {(locale === "ar" ? ar : en).banking.voucher.action}
            </Link>
            {reversible && <TxnReverseButton txnId={row.id} />}
          </span>
        );
      },
    },
  );

  return cols;
}
