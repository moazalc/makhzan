import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { AccountSummary } from "./ledger";
import { balance, inCurrency } from "./format";

const header = (key: keyof typeof en.books.accounts) => ({ en: en.books.accounts[key], ar: ar.books.accounts[key] });

/** The chart of accounts with balances (plan Decision 8). */
export const accountColumns = (main: string): Column<AccountSummary>[] => [
  { id: "code", header: header("code"), cell: (a) => <span className="font-mono text-xs">{a.code}</span> },
  {
    id: "name",
    header: header("name"),
    cell: (a, { locale }) => (
      <span className="inline-flex items-center gap-2">
        <Link href={`/books/accounts/${a.id}`} className="text-primary hover:underline">
          {locale === "ar" ? a.name : (a.nameEn ?? a.name)}
        </Link>
        {a.isUser && (
          <span className="rounded border px-1.5 py-0.5 text-xs text-muted-foreground">
            {locale === "ar" ? ar.books.accounts.userMark : en.books.accounts.userMark}
          </span>
        )}
      </span>
    ),
  },
  { id: "control", header: header("control"), cell: (a) => (a.isControl ? "✓" : "") },
  { id: "currency", header: header("currency"), cell: (a) => a.currency ?? "" },
  {
    id: "balance",
    header: inCurrency(header("balance"), main),
    align: "end",
    cell: (a, { locale }) => <span className="whitespace-nowrap">{balance(a.balanceMain, locale)}</span>,
  },
  {
    id: "held",
    header: header("held"),
    align: "end",
    cell: (a, { locale }) => (a.held ? <span className="whitespace-nowrap">{balance(a.held, locale, a.currency)}</span> : ""),
  },
];
