import type { Prisma } from "@/lib/generated/prisma/client";
import type { Currency } from "@/lib/generated/prisma/enums";

/** Anything that renders as a number — a Prisma `Decimal`, a number, a string. */
type DecimalLike = { toString(): string };

/**
 * Which currency a document's detail page is currently rendering its money in.
 *
 * A vendor invoice is written in the vendor's currency and every figure on the
 * page is stated in it — but the books are in base, and the goods receipt that
 * comes out of the same document shows base only (stock is valued in base).
 * That left the two pages showing the same shipment in two currencies with no
 * way to reconcile them by eye. This is the seam that lets the invoice page
 * switch, without either page recomputing anything it shouldn't.
 *
 * The rule from `lib/fx.ts` still holds: nothing here reads a live rate. `rate`
 * is the document's OWN frozen `exchangeRate`, so switching the view re-states
 * the same historical figures — it never revalues them at today's rate.
 *
 * `m()` covers the figures that only exist in document currency (line prices,
 * subtotals, a derived discount). Figures that have a stored `*Base` twin —
 * `paidAmountBase`, an allocation's `amountBase` — must use the stored value
 * instead: a payment carries its own day's rate, and that gap IS the FX
 * gain/loss. Passing `paidAmount` through `m()` would quietly erase it.
 */
export type MoneyView = {
  /** The code every figure on the page is labelled with right now. */
  currency: Currency;
  base: Currency;
  /** True when the base-currency view is on. */
  showBase: boolean;
  /** True when the document isn't already in base — i.e. the toggle is worth showing. */
  crossCurrency: boolean;
  /** The document's frozen rate (document currency → base). */
  rate: Prisma.Decimal;
  /** A document-currency amount, restated in whatever `currency` currently is. */
  m: (value: DecimalLike) => number;
};

export function invoiceMoneyView(
  doc: { currency: Currency; exchangeRate: Prisma.Decimal },
  base: Currency,
  showBase: boolean,
): MoneyView {
  const crossCurrency = doc.currency !== base;
  const on = crossCurrency && showBase;
  const rate = Number(doc.exchangeRate.toString());
  return {
    currency: on ? base : doc.currency,
    base,
    showBase: on,
    crossCurrency,
    rate: doc.exchangeRate,
    m: (value) => {
      const n = Number(value.toString());
      if (!Number.isFinite(n)) return 0;
      return on ? Math.round(n * rate * 100) / 100 : n;
    },
  };
}

/** Reads the `?cur=` param the CurrencyToggle writes. */
export function wantsBaseView(searchParams: Record<string, string | string[] | undefined>): boolean {
  return searchParams.cur === "base";
}
