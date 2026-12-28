import "server-only";
import type { Currency, Prisma } from "@/lib/generated/prisma/client";
import { FxError, getMainCurrency, rateOn, resolveRate, usdRateFor } from "@/lib/fx";

// ---------------------------------------------------------------------------
// One rate per payment (R3 of the main currency design).
//
// A bill, a salary or a loan is in its own currency and the money leaves some
// account. The form asks for ONE rate, always "1 of the record's currency = ?":
//
//   another currency's account  → into that account's currency
//   the same, but not the main  → into the main currency
//   the main currency           → nothing is asked
//
// Everything else follows. A 730 LYD bill paid from the dollar account at 7.5
// takes $97.33 out and was worth $97.33; no second rate is looked up.
// ---------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;
type Rates = { exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal };

export type DealRates = {
  /** What the record's own currency was worth. */
  record: Rates;
  /** What the account's currency was worth. */
  cash: Rates;
  /** 1 record currency = N account currency; 1 when they are the same. */
  toAccount: Prisma.Decimal;
  crosses: boolean;
  /** What `amount` of the record takes out of (or brings into) the account. */
  inAccount: (amount: Prisma.Decimal) => Prisma.Decimal;
};

export async function dealRates(
  tx: Tx,
  deal: { currency: Currency; accountCurrency: Currency; rate?: string | null; date: Date },
): Promise<DealRates> {
  const { currency, accountCurrency, date } = deal;
  const main = await getMainCurrency();
  const crosses = currency !== accountCurrency;

  const onFile = async (c: Currency): Promise<Rates> => {
    const exchangeRate = await rateOn(c, date, tx);
    const usdRate = await usdRateFor(c, exchangeRate, date, tx);
    // Nothing typed and nothing on file: money of unknown worth is never booked.
    if (usdRate === null) throw new FxError("RATE_REQUIRED", c);
    return { exchangeRate, usdRate };
  };
  /** The main currency's side of a typed rate: 1 main = `perMain` of `c`. */
  const typed = async (c: Currency, perMain: Prisma.Decimal): Promise<Rates> => {
    const exchangeRate = await rateOn(c, date, tx);
    return { exchangeRate, usdRate: perMain.times(exchangeRate).toDecimalPlaces(6) };
  };

  if (!crosses) {
    const rates =
      currency === main || !deal.rate
        ? await onFile(currency)
        : await typed(currency, resolveRate(currency, main, deal.rate).pow(-1));
    const one = resolveRate(currency, currency);
    return { record: rates, cash: rates, toAccount: one, crosses, inAccount: (a) => a };
  }

  const toAccount = resolveRate(currency, accountCurrency, deal.rate);
  return {
    record: accountCurrency === main ? await typed(currency, toAccount.pow(-1)) : await onFile(currency),
    cash: currency === main ? await typed(accountCurrency, toAccount) : await onFile(accountCurrency),
    toAccount,
    crosses,
    inAccount: (a) => a.times(toAccount).toDecimalPlaces(2),
  };
}
