import type { Prisma } from "@/lib/generated/prisma/client";
import type { Currency } from "@/lib/generated/prisma/enums";
import { perMainOf as perMainRate } from "@/lib/measure";

/** Anything that renders as a number — a Prisma `Decimal`, a number, a string. */
type DecimalLike = { toString(): string };

/**
 * Which currency a document's money is being stated in.
 *
 * New documents are in the main currency, so there is nothing to choose and no
 * switch. A document in another currency (an old dinar invoice, a purchase
 * billed in dirhams) opens in the main currency like everything else, with what
 * was agreed and is still owed beside the totals, and can be read in its own.
 *
 * Nothing here reads a live rate: the document's OWN frozen rate does the
 * restating, so switching the view never revalues anything.
 *
 * `m()` covers the figures that only exist in document currency (line prices,
 * a derived discount). Figures with a stored `*Main` twin — `paidAmountMain`, an
 * allocation's `amountMain` — must use the stored value instead: a payment
 * carries its own day's rate, and that gap IS the exchange gain or loss.
 */
export type MoneyView = {
  /** The code every figure is labelled with right now. */
  currency: Currency;
  main: Currency;
  /** True when figures are restated in the main currency. */
  showMain: boolean;
  /** True when the document is in another currency and has a known main value. */
  crossCurrency: boolean;
  /** The document's frozen rate, as "1 main = N of its currency". Null when unknown. */
  perMain: number | null;
  /** A document-currency amount, restated in whatever `currency` currently is. */
  m: (value: DecimalLike) => number;
};

export function invoiceMoneyView(
  doc: { currency: Currency; rateToMain: Prisma.Decimal | null },
  main: Currency,
  showMain: boolean,
): MoneyView {
  const same = doc.currency === main;
  const perMain = same
    ? 1
    : doc.rateToMain
      ? perMainRate(doc.rateToMain).toNumber()
      : null;
  const crossCurrency = !same && perMain !== null;
  const on = crossCurrency && showMain;
  const factor = on ? Number(doc.rateToMain!.toString()) : 1;
  return {
    currency: on ? main : doc.currency,
    main,
    showMain: on,
    crossCurrency,
    perMain,
    m: (value) => {
      const n = Number(value.toString());
      if (!Number.isFinite(n)) return 0;
      // Eight places first, like every stored `*Main` figure, so the two agree.
      return on ? Math.round(Number((n * factor * 100).toFixed(6))) / 100 : n;
    },
  };
}

/** Reads the `?cur=` param the CurrencyToggle writes: the main currency unless the document's own was asked for. */
export function wantsMainView(searchParams: Record<string, string | string[] | undefined>): boolean {
  return searchParams.cur !== "doc";
}

/** A document's frozen rate for a form: "1 main = N of its currency", "" when unknown. */
export function perMainOf(doc: { rateToMain: Prisma.Decimal | null }): string {
  return doc.rateToMain ? perMainRate(doc.rateToMain).toString() : "";
}

/** "Paid X of Y" for a progress strip, in main at the document's own rate, so a settled one reads X of X. */
export function progressMoney(
  doc: {
    currency: Currency;
    rateToMain: Prisma.Decimal | null;
    total: Prisma.Decimal;
    paidAmount: Prisma.Decimal;
  },
  main: Currency,
) {
  const view = invoiceMoneyView(doc, main, true);
  return {
    total: String(view.m(doc.total)),
    paid: String(view.m(doc.paidAmount)),
    currency: view.currency as string,
  };
}
