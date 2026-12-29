import { Prisma } from "@/lib/generated/prisma/client";
import { DEFAULT_MAIN_CURRENCY } from "@/lib/currencies";

// ---------------------------------------------------------------------------
// What an amount is worth in the main currency.
//
// Every money row freezes ONE rate, `rateToMain`: what a unit of its currency was
// worth in the main currency that day (1 for the main currency itself), and beside
// each amount what it came to:
//
//   main = round(amount × rateToMain, 2)
//
// Pure on purpose: no `server-only`, no client, so the move script and the checks
// replay exactly what the writes froze. `lib/fx.ts` adds the lookup.
// ---------------------------------------------------------------------------

/** The main currency's code as SQL text, for statements that measure in the database. */
export const MAIN_SQL = `COALESCE((SELECT s."mainCurrency"::text FROM "AppSettings" s WHERE s."id" = 'app'), '${DEFAULT_MAIN_CURRENCY}')`;

/**
 * The moment a document dated `date` reads its rate at. A rate takes effect
 * from a moment and a day can hold several, but document dates are days (UTC
 * midnight from the picker). So: a document dated today or later reads NOW — the
 * rate the person is looking at — and a backdated one reads the END of its day,
 * the last rate that day ended on.
 */
export function rateMoment(date: Date, now: Date = new Date()): Date {
  const endOfDay = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1) -
      1,
  );
  return endOfDay.getTime() < now.getTime() ? endOfDay : now;
}

/**
 * `amount` at `rateToMain`, to the cent; null when the rate is unknown.
 *
 * Rounded to 8 places first: 1/1.2 is stored as 0.833333333333333, so 0.03 at it
 * comes to a hair under the half cent it really is.
 */
export function mainValue(amount: Prisma.Decimal, rateToMain: Prisma.Decimal): Prisma.Decimal;
export function mainValue(amount: Prisma.Decimal, rateToMain: Prisma.Decimal | null): Prisma.Decimal | null;
export function mainValue(amount: Prisma.Decimal, rateToMain: Prisma.Decimal | null): Prisma.Decimal | null {
  if (rateToMain === null) return null;
  return amount.times(rateToMain).toDecimalPlaces(8).toDecimalPlaces(2);
}

/** `mainValue` in SQL, for the checks and reports that measure in the database. */
export function mainValueSql(amount: string, rateToMain: string): string {
  return `ROUND(ROUND(${amount} * ${rateToMain}, 8), 2)`;
}

/** Decimal places `rateToMain` is stored at. */
export const RATE_PLACES = 15;

/** The same rate read the other way round: "1 LYD = 0.142857…" from "1 USD = 7 LYD". */
export function invertRate(rate: Prisma.Decimal): Prisma.Decimal {
  return new Prisma.Decimal(1).div(rate).toDecimalPlaces(RATE_PLACES);
}

/** A rate as typed, "1 main = 7.3 of it" or "1 of it = 7.3 main", into the main currency. */
export function typedRate({ rate, per }: { rate: string; per: "main" | "currency" }): Prisma.Decimal {
  const typed = new Prisma.Decimal(rate);
  return per === "main" ? invertRate(typed) : typed;
}

/**
 * How many of a currency one of the main currency buys, as people say it. Twelve
 * digits, so a rate typed as 7.3 and stored inverted reads back as 7.3.
 */
export function perMainOf(rateToMain: Prisma.Decimal): Prisma.Decimal {
  return new Prisma.Decimal(1).div(rateToMain).toSignificantDigits(12);
}

/** Two rates that are the same number, whichever way round each was typed. */
export function sameRate(a: Prisma.Decimal, b: Prisma.Decimal): boolean {
  return a.minus(b).abs().lte(b.abs().times("0.000000001"));
}

/** A sum of main-currency values; unknown (null) if either side is. */
export function plusMain(
  a: Prisma.Decimal | null,
  b: Prisma.Decimal | null,
): Prisma.Decimal | null {
  if (a === null || b === null) return null;
  return a.plus(b);
}

export type RateRow = {
  effectiveFrom: Date;
  createdAt: Date;
  rateToMain: Prisma.Decimal;
};

/**
 * The rate in force at `moment` among one currency's `rows`: the latest
 * `effectiveFrom` at or before it, a tie going to the later `createdAt`, the same
 * order `rateRowOn` reads. Callers pass rows with corrected ones already removed.
 */
export function rateAt(rows: RateRow[], moment: Date): Prisma.Decimal | null {
  let best: RateRow | null = null;
  for (const row of rows) {
    if (row.effectiveFrom.getTime() > moment.getTime()) continue;
    if (
      !best ||
      row.effectiveFrom.getTime() > best.effectiveFrom.getTime() ||
      (row.effectiveFrom.getTime() === best.effectiveFrom.getTime() &&
        row.createdAt.getTime() > best.createdAt.getTime())
    ) {
      best = row;
    }
  }
  return best ? best.rateToMain : null;
}

/** A document line as the counter bank rate difference reads it. */
export type BankPricedLine = {
  lineSubtotal: Prisma.Decimal;
  lineTax: Prisma.Decimal;
  bankPriced: boolean;
};

/**
 * An old counter sale's bank rate difference: the part of its value that came
 * from pricing at the bank rate rather than the cash rate, over the lines priced
 * FROM A MAIN-CURRENCY LIST PRICE AT THE BANK RATE only (`bankPriced`). Nothing
 * is priced that way any more; a return of such a sale still gives its share back.
 *
 *   gap = value at the document's rate − value at `priceRate`
 *
 * Null when no line is bank-priced, the document has no price rate, or its own
 * rate is unknown.
 */
export function counterBankRateDiffMain(args: {
  lines: BankPricedLine[];
  rateToMain: Prisma.Decimal | null;
  /** `Invoice.priceRate`: how many of the document's currency one main bought. */
  priceRate: Prisma.Decimal | null;
}): Prisma.Decimal | null {
  const { rateToMain, priceRate } = args;
  if (rateToMain === null || priceRate === null) return null;
  const bank = args.lines.filter((l) => l.bankPriced);
  if (bank.length === 0) return null;
  const sum = bank.reduce((s, l) => s.plus(l.lineSubtotal).plus(l.lineTax), new Prisma.Decimal(0));
  return mainValue(sum, rateToMain).minus(mainValue(sum, invertRate(priceRate)));
}
