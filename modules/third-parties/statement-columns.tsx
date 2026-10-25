import Link from "next/link";
import { Paperclip } from "lucide-react";
import type { Column, CellContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { StatusBadge } from "@/components/ui/status-badge";
import { LINE_KIND_TONE, lineKind } from "./line-kind";
import type { Locale } from "@/lib/i18n/config";
import { formatMoney, formatNumber, decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type {
  StatementLine,
  StatementExportRow,
  StatementSettlement,
  StatementSide,
} from "./statement";
import { NetBalance } from "./components/net-balance";

/**
 * The statement's columns: date, reference, description, debit, credit, balance —
 * the classic كشف حساب shape, because that is what a customer disputing a
 * balance expects to be handed.
 *
 * Debit/credit rather than one signed amount column: nobody has to read a minus
 * sign, and the two totals it produces ("you were billed 3,000, you paid 1,200")
 * are worth having on their own. Which column a row lands in flips between
 * RECEIVABLE and PAYABLE — that lives in `splitDebitCredit`, not here.
 *
 * Headers come from both dictionaries at module scope, the same way every other
 * column file in the app builds them: a `Column` carries a header per locale,
 * not a pre-resolved string, which is also what lets the export reuse them.
 */
const cols = { en: en.thirdParties.statement.columns, ar: ar.thirdParties.statement.columns };
const entryType = {
  en: en.thirdParties.statement.entryType,
  ar: ar.thirdParties.statement.entryType,
};
const directions = {
  en: en.thirdParties.statement.direction,
  ar: ar.thirdParties.statement.direction,
};
const sideColumns = {
  en: en.thirdParties.statement.sideColumns,
  ar: ar.thirdParties.statement.sideColumns,
};
const kinds = {
  en: en.thirdParties.statement.lineKind,
  ar: ar.thirdParties.statement.lineKind,
};

function dateCell(date: Date, ctx: CellContext) {
  return <DateText value={date} ctx={ctx} />;
}

/**
 * Description, falling back to the type label so a row is never blank.
 * Takes only the two fields it reads, so the screen row and the flattened
 * export row both satisfy it.
 */
function describe(
  row: Pick<StatementLine, "description" | "type">,
  locale: Locale,
) {
  return row.description || entryType[locale][row.type] || row.type;
}

/** The account's own name, Arabic-primary like every other name in the app. */
function accountName(settlement: StatementSettlement, locale: Locale) {
  return locale === "ar"
    ? settlement.accountName
    : (settlement.accountNameEn ?? settlement.accountName);
}

/**
 * The settling movement, as one string — voucher number then account.
 *
 * Shared by the screen cell and the export so the spreadsheet says exactly what
 * the page said. The separator is a middle dot rather than a comma because the
 * two halves are not a list: one is a reference, the other is a place.
 */
function settledVia(settlement: StatementSettlement, locale: Locale) {
  const name = accountName(settlement, locale);
  return settlement.ref ? `${settlement.ref} · ${name}` : name;
}

/**
 * `showRates` adds the frozen rate and base value per row. Off by default: it is
 * genuinely useful internally and pure noise on the copy handed to a customer,
 * which is why it is a toggle rather than a decision made once for everyone.
 *
 * `showLinks` does the same for the two INTERNAL facts about a row: which of our
 * bank accounts the cash landed in, and whether there is paper filed behind it.
 * The customer needs to see that they paid 3,000 on the 12th; which drawer it
 * went into is our business, and printing it on the copy they are handed
 * volunteers our banking arrangements to everyone who ever disputes a balance.
 *
 * It is a SECOND toggle rather than a widening of `showRates` on purpose. That
 * one is documented as an FX-reconciliation aid; somebody chasing a payment and
 * somebody reconciling a currency want different columns, and folding them
 * together would mean neither can be had without the other.
 *
 * A `partyHref` is required to render the paperclip, because the paperclip is a
 * LINK — an indicator that says "there is a document" without saying where is
 * an invitation to go hunting. It points at the party's Documents tab, anchored
 * on this entry.
 */
export function statementColumns({
  currency,
  direction,
  baseCurrency,
  showRates,
  showLinks = false,
  showNotes = false,
  partyHref,
}: {
  currency: string;
  /**
   * The block's side. It names the money columns — on what a party owes us a
   * debit is a CHARGE, on what we owe them it is a PAYMENT, and on a one-table
   * (NET) block they are plain Debit and Credit. Each row's badge reads the
   * row's OWN side, which on a NET block differs from row to row.
   */
  direction: StatementSide;
  baseCurrency: string;
  showRates: boolean;
  showLinks?: boolean;
  /** The row's note under its description. */
  showNotes?: boolean;
  partyHref?: string;
}): Column<StatementLine>[] {
  const columns: Column<StatementLine>[] = [
    {
      id: "valueDate",
      header: { en: cols.en.date, ar: cols.ar.date },
      cell: (row, { locale, calendar }) => (
        <span className="whitespace-nowrap text-muted-foreground">
          {dateCell(row.valueDate, { locale, calendar })}
        </span>
      ),
    },
    {
      id: "ref",
      header: { en: cols.en.ref, ar: cols.ar.ref },
      // The badge says what the row IS before the reader has to parse the
      // description — an invoice, a payment and a credit note otherwise look
      // identical.
      cell: (row, { locale }) => {
        const kind = lineKind(row, row.direction);
        const badge = <StatusBadge tone={LINE_KIND_TONE[kind]} label={kinds[locale][kind]} />;
        const ref = !row.ref ? null : !row.href ? (
          <span className="font-mono text-sm">{row.ref}</span>
        ) : (
          <Link href={row.href} className="font-mono text-sm underline-offset-4 hover:underline">
            {row.ref}
          </Link>
        );
        return (
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 whitespace-nowrap">
            {badge}
            {ref}
          </span>
        );
      },
    },
    {
      id: "description",
      header: { en: cols.en.description, ar: cols.ar.description },
      // The paperclip rides HERE rather than in a column of its own: a whole
      // column carrying one icon on a handful of rows is mostly empty cells,
      // and the description is what the icon is qualifying anyway.
      cell: (row, { locale }) => {
        const described = describe(row, locale);
        const text =
          showNotes && row.note ? (
            <span>
              {described}
              <span className="block text-xs text-muted-foreground">{row.note}</span>
            </span>
          ) : (
            described
          );
        if (!showLinks || row.documentCount === 0 || !partyHref) return text;
        return (
          <span className="flex items-center gap-1.5">
            {text}
            <Link
              href={`${partyHref}?tab=documents#entry-${row.id}`}
              title={cols[locale].documents.replace("{count}", String(row.documentCount))}
              className="inline-flex items-center gap-0.5 text-muted-foreground hover:text-foreground"
            >
              <Paperclip className="size-3.5" />
              {row.documentCount > 1 && (
                <span className="text-xs tabular-nums">{row.documentCount}</span>
              )}
            </Link>
          </span>
        );
      },
    },
  ];

  // Inserted BEFORE the money columns, and that position is load-bearing. The
  // footer in `party-statement.tsx` spans its label by counting columns back
  // from the END (`columns.length - (showRates ? 5 : 3)`), so any column added
  // ahead of `debit` is absorbed by that span for free — one added after it
  // would silently shift the totals row one cell out of line with the figures
  // it is totalling.
  if (showLinks) {
    columns.push({
      id: "settledVia",
      header: { en: cols.en.settledVia, ar: cols.ar.settledVia },
      cell: (row, { locale }) => {
        if (!row.settledVia) return <span className="text-muted-foreground">—</span>;
        const { ref, accountId } = row.settledVia;
        return (
          <span className="flex flex-wrap items-baseline gap-x-1.5 whitespace-nowrap">
            {ref && <span className="font-mono text-sm">{ref}</span>}
            <Link
              href={`/banking/${accountId}`}
              className="text-sm underline-offset-4 hover:underline"
            >
              {accountName(row.settledVia, locale)}
            </Link>
          </span>
        );
      },
    });
  }

  columns.push(
    {
      id: "debit",
      header: { en: sideColumns.en[direction].debit, ar: sideColumns.ar[direction].debit },
      align: "end",
      cell: (row, { locale }) => (row.debit ? formatNumber(row.debit, locale) : null),
    },
    {
      id: "credit",
      header: { en: sideColumns.en[direction].credit, ar: sideColumns.ar[direction].credit },
      align: "end",
      cell: (row, { locale }) => (row.credit ? formatNumber(row.credit, locale) : null),
    },
  );

  if (showRates) {
    columns.push(
      {
        id: "exchangeRate",
        header: { en: cols.en.rate, ar: cols.ar.rate },
        align: "end",
        // The rate frozen on the entry when it was posted — not today's. Six
        // decimals, like the column it comes from.
        cell: (row, { locale }) =>
          formatNumber(row.exchangeRate, locale, { maximumFractionDigits: 6 }),
      },
      {
        id: "amountBase",
        header: {
          en: `${cols.en.valueIn} ${baseCurrency}`,
          ar: `${cols.ar.valueIn} ${baseCurrency}`,
        },
        align: "end",
        cell: (row, { locale }) => formatNumber(row.amountBase, locale),
      },
    );
  }

  columns.push({
    id: "balance",
    header: { en: cols.en.balance, ar: cols.ar.balance },
    align: "end",
    // The only column carrying its currency: the running balance is the figure
    // someone reads off in isolation, and it must never be ambiguous about
    // which currency it is in. On a NET block it also names its side — the
    // figure alone cannot say who owes whom.
    cell: (row, { locale }) =>
      direction === "NET" ? (
        <NetBalance balance={row.balance} currency={currency} locale={locale} />
      ) : (
        formatMoney(row.balance, currency, locale)
      ),
  });

  return columns;
}

/**
 * The spreadsheet's columns — a FLAT statement, one sheet for every block.
 *
 * The screen shows one table per (currency, direction) with the block named in
 * its heading; a spreadsheet has no headings, so currency and direction become
 * columns and the opening balance becomes a row. That is what lets someone
 * filter or pivot the sheet and still have every figure explain itself, and it
 * is why this is a separate column array rather than the screen's with export
 * values bolted on.
 *
 * Money goes out as bare numbers so Excel can sum it; the currency column is
 * what keeps that unambiguous. The rate and base value are always included here
 * — the toggle exists to keep a printed customer copy clean, and a spreadsheet
 * has room.
 */
export function statementExportColumns(
  baseCurrency: string,
): Column<StatementExportRow>[] {
  return [
    {
      id: "currency",
      header: { en: "Currency", ar: "العملة" },
      cell: (row) => row.currency,
      exportValue: (row) => row.currency,
    },
    {
      id: "direction",
      header: {
        en: en.thirdParties.statement.toolbar.direction,
        ar: ar.thirdParties.statement.toolbar.direction,
      },
      cell: (row, { locale }) => directions[locale][row.direction],
      exportValue: (row, { locale }) => directions[locale][row.direction],
    },
    {
      id: "valueDate",
      header: { en: cols.en.date, ar: cols.ar.date },
      cell: (row, { locale, calendar }) => (row.valueDate ? dateCell(row.valueDate, { locale, calendar }) : null),
      // Null on the synthetic opening row: it is a position, not something that
      // happened on a day.
      exportValue: (row) => row.valueDate,
      exportFormat: "date",
    },
    {
      id: "ref",
      header: { en: cols.en.ref, ar: cols.ar.ref },
      cell: (row) => row.ref,
      exportValue: (row) => row.ref,
    },
    {
      id: "description",
      header: { en: cols.en.description, ar: cols.ar.description },
      cell: (row, { locale }) =>
        row.isOpening ? openingLabel(locale) : describe(row, locale),
      exportValue: (row, { locale }) =>
        row.isOpening ? openingLabel(locale) : describe(row, locale),
    },
    {
      id: "note",
      header: { en: cols.en.note, ar: cols.ar.note },
      cell: (row) => row.note,
      exportValue: (row) => row.note,
    },
    // Unconditional, like the rate columns below and for the same reason: the
    // toggle exists to keep a PRINTED customer copy clean, and a spreadsheet is
    // an internal working file with room to spare. It is also the column that
    // makes the export worth taking — "which account did this land in, a year
    // ago" is a question you answer by filtering a sheet, not by scrolling a
    // page.
    {
      id: "settledVia",
      header: { en: cols.en.settledVia, ar: cols.ar.settledVia },
      cell: (row, { locale }) => (row.settledVia ? settledVia(row.settledVia, locale) : null),
      exportValue: (row, { locale }) =>
        row.settledVia ? settledVia(row.settledVia, locale) : null,
    },
    {
      id: "debit",
      header: { en: cols.en.debit, ar: cols.ar.debit },
      align: "end",
      cell: (row, { locale }) => (row.debit ? formatNumber(row.debit, locale) : null),
      exportValue: (row) => decimalToNumber(row.debit),
      exportFormat: "money",
    },
    {
      id: "credit",
      header: { en: cols.en.credit, ar: cols.ar.credit },
      align: "end",
      cell: (row, { locale }) => (row.credit ? formatNumber(row.credit, locale) : null),
      exportValue: (row) => decimalToNumber(row.credit),
      exportFormat: "money",
    },
    {
      id: "balance",
      header: { en: cols.en.balance, ar: cols.ar.balance },
      align: "end",
      cell: (row, { locale }) => formatMoney(row.balance, row.currency, locale),
      exportValue: (row) => decimalToNumber(row.balance),
      exportFormat: "money",
    },
    {
      id: "exchangeRate",
      header: { en: cols.en.rate, ar: cols.ar.rate },
      align: "end",
      cell: (row, { locale }) =>
        row.isOpening ? null : formatNumber(row.exchangeRate, locale, { maximumFractionDigits: 6 }),
      exportValue: (row) => (row.isOpening ? null : decimalToNumber(row.exchangeRate)),
      exportFormat: "number",
    },
    {
      id: "amountBase",
      // Carries the base code, like the screen's does: a bare "Value in" column
      // in a spreadsheet is a number in no stated currency.
      header: {
        en: `${cols.en.valueIn} ${baseCurrency}`,
        ar: `${cols.ar.valueIn} ${baseCurrency}`,
      },
      align: "end",
      cell: (row, { locale }) => (row.isOpening ? null : formatNumber(row.amountBase, locale)),
      exportValue: (row) => (row.isOpening ? null : decimalToNumber(row.amountBase)),
      exportFormat: "money",
    },
  ];
}

function openingLabel(locale: Locale) {
  return locale === "ar"
    ? ar.thirdParties.statement.openingBalance
    : en.thirdParties.statement.openingBalance;
}
