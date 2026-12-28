import "server-only";
import type { Currency, Prisma } from "@/lib/generated/prisma/client";
import { FxError, getMainCurrency, rateRowOn, resolveRate } from "@/lib/fx";
import { RATE_PLACES, invertRate } from "@/lib/measure";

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
// takes $97.33 out and was worth $97.33; no second rate is looked up. Only when
// neither side is the main currency is one read, the account's: a record paid
// with foreign money was worth what that money was.
// ---------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;

export type DealRates = {
  /** What one of the record's own currency was worth in the main one. */
  record: Prisma.Decimal;
  /** What one of the account's currency was worth in the main one. */
  cash: Prisma.Decimal;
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
  // Nothing typed and nothing on file: money of unknown worth is never booked.
  const onFile = async (c: Currency) => {
    const row = await rateRowOn(c, date, tx);
    if (!row) throw new FxError("RATE_REQUIRED", c);
    return row.rate;
  };

  if (currency === accountCurrency) {
    const rate =
      currency === main || !deal.rate
        ? await onFile(currency)
        : resolveRate(currency, main, deal.rate).toDecimalPlaces(RATE_PLACES);
    return { record: rate, cash: rate, toAccount: resolveRate(currency, currency), crosses: false, inAccount: (a) => a };
  }

  const toAccount = resolveRate(currency, accountCurrency, deal.rate);
  const cash =
    currency === main ? invertRate(toAccount) : accountCurrency === main ? resolveRate(main, main) : await onFile(accountCurrency);
  return {
    // Worth what was paid for it, so the two sides of one payment never disagree.
    record: currency === main ? resolveRate(main, main) : toAccount.times(cash).toDecimalPlaces(RATE_PLACES),
    cash,
    toAccount,
    crosses: true,
    inAccount: (a) => a.times(toAccount).toDecimalPlaces(2),
  };
}
