import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { formatMoney } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { LedgerViewRow } from "./ledger";
import { SourceCell, sourcelessLabel } from "./entry-columns";
import { balance, usd } from "./format";
import { sourceLabel } from "./filters";

const l = (key: keyof typeof en.books.ledger) => ({ en: en.books.ledger[key], ar: ar.books.ledger[key] });
const e = (key: keyof typeof en.books.entry) => ({ en: en.books.entry[key], ar: ar.books.entry[key] });
const num = (d: { toFixed(n: number): string } | null) => (d ? Number(d.toFixed(2)) : null);

/** The ledger's columns. The held running balance column is added only when there is one to show. */
export function ledgerColumns(heldCurrency: string | null): Column<LedgerViewRow>[] {
  const cols: Column<LedgerViewRow>[] = [
    {
      id: "date",
      header: e("date"),
      cell: (row, ctx) =>
        row.opening ? (
          <span className="font-medium">{(ctx.locale === "ar" ? ar : en).books.ledger.opening}</span>
        ) : (
          <span className="whitespace-nowrap text-muted-foreground">
            <DateText value={row.date!} ctx={ctx} />
          </span>
        ),
      exportValue: (row, { locale }) => (row.opening ? (locale === "ar" ? ar : en).books.ledger.opening : row.date),
      exportFormat: "date",
    },
    {
      id: "entry",
      header: l("entry"),
      cell: (row) =>
        row.entryId ? (
          <Link href={`/books/journal/${row.entryId}`} className="font-mono text-xs text-primary hover:underline">
            {row.number}
          </Link>
        ) : null,
      exportValue: (row) => row.number,
    },
    {
      id: "source",
      header: e("source"),
      cell: (row, { locale }) => (row.opening ? null : <SourceCell type={row.sourceType} link={row.source} locale={locale} kind={row.kind ?? undefined} />),
      exportValue: (row, { locale }) =>
        !row.sourceType
          ? sourcelessLabel(row.kind, locale)
          : [sourceLabel(row.sourceType)[locale], row.source?.label !== row.sourceType ? row.source?.label : null].filter(Boolean).join(" "),
    },
    {
      id: "party",
      header: l("party"),
      cell: (row) => row.partyName ?? "",
      exportValue: (row) => row.partyName,
    },
    {
      id: "amount",
      header: e("held"),
      align: "end",
      cell: (row, { locale }) => (row.amount && row.currency ? formatMoney(row.amount, row.currency, locale) : ""),
      exportValue: (row) => num(row.amount),
      exportFormat: "money",
    },
    {
      id: "debit",
      header: e("debit"),
      align: "end",
      cell: (row, { locale }) => (row.debitMain?.gt(0) ? usd(row.debitMain, locale) : ""),
      exportValue: (row) => num(row.debitMain),
      exportFormat: "money",
    },
    {
      id: "credit",
      header: e("credit"),
      align: "end",
      cell: (row, { locale }) => (row.creditMain?.gt(0) ? usd(row.creditMain, locale) : ""),
      exportValue: (row) => num(row.creditMain),
      exportFormat: "money",
    },
    {
      id: "running",
      header: { en: "Balance (USD, Dr +)", ar: "الرصيد (دولار، المدين +)" },
      align: "end",
      cell: (row, { locale }) => <span className="whitespace-nowrap font-medium">{balance(row.runningMain, locale)}</span>,
      exportValue: (row) => num(row.runningMain),
      exportFormat: "money",
    },
  ];
  if (heldCurrency) {
    cols.push({
      id: "runningHeld",
      header: {
        en: en.books.ledger.runningHeld.replace("{currency}", heldCurrency),
        ar: ar.books.ledger.runningHeld.replace("{currency}", heldCurrency),
      },
      align: "end",
      cell: (row, { locale }) =>
        row.runningHeld ? <span className="whitespace-nowrap">{balance(row.runningHeld, locale, heldCurrency)}</span> : "",
      exportValue: (row) => num(row.runningHeld),
      exportFormat: "money",
    });
  }
  return cols;
}
