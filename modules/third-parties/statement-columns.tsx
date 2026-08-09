import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import type { Locale } from "@/lib/i18n/config";
import { formatMoney, formatNumber, decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { StatementLine, StatementExportRow } from "./statement";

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

function dateCell(date: Date, locale: Locale) {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
  }).format(date);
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

/**
 * `showRates` adds the frozen rate and base value per row. Off by default: it is
 * genuinely useful internally and pure noise on the copy handed to a customer,
 * which is why it is a toggle rather than a decision made once for everyone.
 */
export function statementColumns({
  currency,
  baseCurrency,
  showRates,
}: {
  currency: string;
  baseCurrency: string;
  showRates: boolean;
}): Column<StatementLine>[] {
  const columns: Column<StatementLine>[] = [
    {
      id: "valueDate",
      header: { en: cols.en.date, ar: cols.ar.date },
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap text-muted-foreground">
          {dateCell(row.valueDate, locale)}
        </span>
      ),
    },
    {
      id: "ref",
      header: { en: cols.en.ref, ar: cols.ar.ref },
      cell: (row) => {
        if (!row.ref) return <span className="text-muted-foreground">—</span>;
        if (!row.href) return <span className="font-mono text-sm">{row.ref}</span>;
        return (
          <Link href={row.href} className="font-mono text-sm underline-offset-4 hover:underline">
            {row.ref}
          </Link>
        );
      },
    },
    {
      id: "description",
      header: { en: cols.en.description, ar: cols.ar.description },
      cell: (row, { locale }) => describe(row, locale),
    },
    {
      id: "debit",
      header: { en: cols.en.debit, ar: cols.ar.debit },
      align: "end",
      cell: (row, { locale }) => (row.debit ? formatNumber(row.debit, locale) : null),
    },
    {
      id: "credit",
      header: { en: cols.en.credit, ar: cols.ar.credit },
      align: "end",
      cell: (row, { locale }) => (row.credit ? formatNumber(row.credit, locale) : null),
    },
  ];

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
    // which currency it is in.
    cell: (row, { locale }) => formatMoney(row.balance, currency, locale),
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
      cell: (row, { locale }) => (row.valueDate ? dateCell(row.valueDate, locale) : null),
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
