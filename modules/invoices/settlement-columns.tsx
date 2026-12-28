import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { StatusBadge } from "@/components/ui/status-badge";
import { decimalToNumber, formatMoney, formatNumber } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import { returnTone } from "./status-tone";
import type { SettlementRow } from "./settlements";
import { UndoDiscountButton } from "./components/undo-discount-button";

/**
 * The settlement table's columns — date, type, reference, account, amount.
 *
 * One column set for payments, credit notes and refunds, on both sides of the
 * business. Where a column does not apply to a row it renders an em dash rather
 * than being split off into a table of its own: two tables cannot be footed
 * together, and "settled vs remaining" is the only figure on this tab anyone
 * actually reads off it.
 *
 * Headers come from both dictionaries at module scope, like every other column
 * file in the app — a `Column` carries a header per locale, not a resolved
 * string.
 */
const t = { en: en.invoices.settlement, ar: ar.invoices.settlement };
const cols = { en: t.en.cols, ar: t.ar.cols };

/** The account's own name, Arabic-primary like every other name in the app. */
function accountName(
  account: NonNullable<SettlementRow["account"]>,
  locale: Locale,
) {
  return locale === "ar" ? account.name : (account.nameEn ?? account.name);
}

/**
 * Spelled out rather than interpolated: Tailwind scans source text for class
 * names, and a `text-${tone}` template would compile to nothing at all.
 */
const TONE_CLASS = {
  success: "text-success",
  destructive: "text-destructive",
} as const;

function Dash() {
  return <span className="text-muted-foreground">—</span>;
}

export function settlementColumns({
  currency,
  mainCurrency,
  showMain,
  showMainColumn,
  undoDiscountsOf,
}: {
  /** The currency the page is stating its money in right now. */
  currency: string;
  mainCurrency: string;
  /** The page is stating a document in another currency in the main one. */
  showMain: boolean;
  /** The document is in another currency, so each row says its main value too. */
  showMainColumn: boolean;
  /** The invoice whose late discounts the viewer may undo, if they may. */
  undoDiscountsOf?: string;
}): Column<SettlementRow>[] {
  const columns: Column<SettlementRow>[] = [
    {
      id: "date",
      header: { en: cols.en.date, ar: cols.ar.date },
      cell: (row, ctx) => <DateText value={row.date} ctx={ctx} />,
      exportValue: (row) => row.date,
    },
    {
      id: "type",
      header: { en: cols.en.type, ar: cols.ar.type },
      cell: (row, { locale }) => (
        <span className="flex flex-wrap items-center gap-1.5 whitespace-nowrap">
          {t[locale].kind[row.kind]}
          {/* A dollar debt paid in dinars: how — cash or transfer. */}
          {row.rateType && (
            <span className="text-xs text-muted-foreground">
              {(locale === "ar" ? ar : en).money.rates[row.rateType === "BANK" ? "typeBank" : "typeCash"]}
            </span>
          )}
          {/* Returns only. The chip says what happened to the money, which is
              the one thing about a return that changes after it is raised. */}
          {row.status && (
            <StatusBadge
              {...returnTone(row.status)}
              label={(locale === "ar" ? ar : en).invoices.creditNote.status[row.status]}
            />
          )}
        </span>
      ),
      exportValue: (row, { locale }) => t[locale].kind[row.kind],
    },
    {
      id: "reference",
      header: { en: cols.en.reference, ar: cols.ar.reference },
      cell: (row) => {
        // A late discount has no paper of its own; its note says why.
        if (row.kind === "DISCOUNT") {
          return row.note ? <span className="text-xs text-muted-foreground">{row.note}</span> : <Dash />;
        }
        if (!row.ref && !row.externalRef) return <Dash />;
        return (
          <span className="flex flex-wrap items-baseline gap-x-1.5 whitespace-nowrap">
            {row.ref &&
              (row.href ? (
                <Link
                  href={row.href}
                  className="font-mono text-xs underline-offset-4 hover:underline"
                >
                  {row.ref}
                </Link>
              ) : (
                <span className="font-mono text-xs">{row.ref}</span>
              ))}
            {/* The bank's reference or the cheque number, transcribed by hand —
                muted, because it is somebody else's identifier for the same
                movement and ours is the one being cited. */}
            {row.externalRef && (
              <span className="text-xs text-muted-foreground">{row.externalRef}</span>
            )}
          </span>
        );
      },
      exportValue: (row) =>
        (row.kind === "DISCOUNT" ? row.note : [row.ref, row.externalRef].filter(Boolean).join(" · ")) || null,
    },
    {
      id: "account",
      header: { en: cols.en.account, ar: cols.ar.account },
      cell: (row, { locale }) =>
        row.account ? (
          <Link
            href={`/banking/${row.account.id}`}
            className="underline-offset-4 hover:underline"
          >
            {accountName(row.account, locale)}
          </Link>
        ) : (
          // A credit note moved no cash, so there is no account to name. The
          // refund that settles it later is its own row, and that one has one.
          <Dash />
        ),
      exportValue: (row, { locale }) => (row.account ? accountName(row.account, locale) : null),
    },
    {
      id: "amount",
      header: { en: cols.en.amount, ar: cols.ar.amount },
      align: "end",
      // The row's OWN frozen value in main view — a payment carries the rate of
      // the day it moved, so it is never re-converted here.
      cell: (row, { locale }) => (
        <span className="tabular-nums">
          <span className={TONE_CLASS[row.tone]}>
            {row.sign}
            {formatMoney(showMain ? row.amountMain : row.amount, currency, locale)}
          </span>
          {/* What was really handed over, when that was another currency. */}
          {row.cashLeg && (
            <span className="block text-xs text-muted-foreground">
              {formatMoney(row.cashLeg.amount, row.cashLeg.currency, locale)} ·{" "}
              {formatNumber(row.cashLeg.rate, locale, { maximumFractionDigits: 6 })}
            </span>
          )}
        </span>
      ),
      exportValue: (row) => decimalToNumber(showMain ? row.amountMain : row.amount),
    },
  ];

  if (showMainColumn && !showMain) {
    columns.push({
      id: "amountMain",
      header: { en: `${cols.en.value} (${mainCurrency})`, ar: `${cols.ar.value} (${mainCurrency})` },
      align: "end",
      cell: (row, { locale }) => (
        <span className="tabular-nums">{formatMoney(row.amountMain, mainCurrency, locale)}</span>
      ),
      exportValue: (row) => decimalToNumber(row.amountMain),
    });
  }

  if (undoDiscountsOf) {
    columns.push({
      id: "undo",
      header: { en: "", ar: "" },
      align: "end",
      cell: (row) =>
        row.kind === "DISCOUNT" ? <UndoDiscountButton discountId={row.id} invoiceId={undoDiscountsOf} /> : null,
    });
  }

  return columns;
}
