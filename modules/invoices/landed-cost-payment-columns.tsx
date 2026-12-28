import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { decimalToNumber, formatMoney, formatNumber } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { LandedCostPaymentRow } from "./landed-cost-payments";

/**
 * The settlement history of one shipment's costs.
 *
 * The invoice's settlement table's sibling, and deliberately not the same
 * column set: a landed-cost payment settles ONE named cost, and it settles it
 * either out of an account or by the vendor fronting it — neither of which an
 * invoice allocation can do. What they share is the chrome and the vocabulary,
 * so the two tables read as the same kind of thing.
 *
 * The main-currency value is a permanent column here rather than a toggled one.
 * The amount column mixes currencies — $200 of freight beside 1,500 LYD of
 * customs, each settled in its own — so this is the one the footer can total.
 */
const t = { en: en.purchases.landedCosts, ar: ar.purchases.landedCosts };
const settlement = { en: en.invoices.settlement, ar: ar.invoices.settlement };

/** The party's own name, Arabic-primary like every other name in the app. */
function partyName(party: NonNullable<LandedCostPaymentRow["party"]>, locale: Locale) {
  return locale === "ar" ? party.name : (party.nameEn ?? party.name);
}

function Dash() {
  return <span className="text-muted-foreground">—</span>;
}

export function landedCostPaymentColumns({
  mainCurrency,
  showRates,
}: {
  mainCurrency: string;
  showRates: boolean;
}): Column<LandedCostPaymentRow>[] {
  const columns: Column<LandedCostPaymentRow>[] = [
    {
      id: "date",
      header: { en: settlement.en.cols.date, ar: settlement.ar.cols.date },
      cell: (row, ctx) => <DateText value={row.date} ctx={ctx} />,
      exportValue: (row) => row.date,
    },
    {
      id: "cost",
      header: { en: t.en.cols.label, ar: t.ar.cols.label },
      // The whole point of line-scoped payments, and useless if the history
      // doesn't say which cost the money went to.
      cell: (row) => row.costLabel ?? <Dash />,
      exportValue: (row) => row.costLabel,
    },
    {
      id: "type",
      header: { en: settlement.en.cols.type, ar: settlement.ar.cols.type },
      cell: (row, { locale }) =>
        row.kind === "VENDOR" ? t[locale].paidByVendor : settlement[locale].kind.PAYMENT,
      exportValue: (row, { locale }) =>
        row.kind === "VENDOR" ? t[locale].paidByVendor : settlement[locale].kind.PAYMENT,
    },
    {
      id: "party",
      header: { en: t.en.paidFrom, ar: t.ar.paidFrom },
      // One column for two kinds of link: the account the cash left, or the
      // vendor now owed for it.
      cell: (row, { locale }) =>
        row.party ? (
          <Link href={row.party.href} className="underline-offset-4 hover:underline">
            {partyName(row.party, locale)}
          </Link>
        ) : (
          <Dash />
        ),
      exportValue: (row, { locale }) => (row.party ? partyName(row.party, locale) : null),
    },
    {
      id: "reference",
      header: { en: settlement.en.cols.reference, ar: settlement.ar.cols.reference },
      cell: (row) => {
        if (!row.ref && !row.externalRef) return <Dash />;
        return (
          <span className="flex flex-wrap items-baseline gap-x-1.5 whitespace-nowrap">
            {row.ref && <span className="font-mono text-xs">{row.ref}</span>}
            {row.externalRef && (
              <span className="text-xs text-muted-foreground">{row.externalRef}</span>
            )}
          </span>
        );
      },
      exportValue: (row) => [row.ref, row.externalRef].filter(Boolean).join(" · ") || null,
    },
    {
      id: "amount",
      header: { en: t.en.cols.amount, ar: t.ar.cols.amount },
      align: "end",
      cell: (row, { locale }) => (
        <span className="tabular-nums">
          {formatMoney(row.amount, row.currency ?? mainCurrency, locale)}
          {/* Settled out of an account in a third currency: say what actually
              left it, or the row explains only half of itself. */}
          {row.cashLeg && (
            <span className="ms-2 text-xs text-muted-foreground">
              ({t[locale].cashLeg}: {formatMoney(row.cashLeg.amount, row.cashLeg.currency, locale)})
            </span>
          )}
        </span>
      ),
      exportValue: (row) => Number(row.amount),
    },
  ];

  if (showRates) {
    columns.push({
      id: "exchangeRate",
      header: { en: settlement.en.cols.rate, ar: settlement.ar.cols.rate },
      align: "end",
      // The cost's FROZEN rate, copied onto the payment: the rate the cost went
      // into stock at, not the rate on the day it was settled.
      cell: (row, { locale }) =>
        formatNumber(row.perMain, locale, { maximumFractionDigits: 6 }),
      exportValue: (row) => decimalToNumber(row.perMain),
    });
  }

  columns.push({
    id: "amountMain",
    header: {
      en: `${t.en.cols.converted} (${mainCurrency})`,
      ar: `${t.ar.cols.converted} (${mainCurrency})`,
    },
    align: "end",
    cell: (row, { locale }) => (
      <span className="tabular-nums font-medium">
        {formatMoney(row.amountMain, mainCurrency, locale)}
      </span>
    ),
    exportValue: (row) => decimalToNumber(row.amountMain),
  });

  return columns;
}
