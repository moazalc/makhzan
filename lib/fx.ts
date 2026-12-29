import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Currency, RateType } from "@/lib/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { CURRENCY_CODES } from "@/lib/currencies";
import { perMainOf, rateMoment, sameRate } from "@/lib/measure";
import { getSettings } from "@/modules/settings/service";

// ---------------------------------------------------------------------------
// The FX chokepoint (spec §3.5.5).
//
// Same role `lib/command.ts` plays for mutations: ONE place currency conversion
// happens, so a module added in two years cannot invent an eighth answer to
// "which rate?". Before this file there were seven — banking grouped per
// currency and refused to total, invoices locked one currency per document,
// landed costs converted into the invoice's currency, warehouses summed mixed
// currencies and nulled the label.
//
// The rule everything here serves:
//
//   Every time money moves, record what it was worth in the main currency THAT
//   DAY, and never recompute it.
//
// So the functions below are for the moment of the WRITE. Nothing reads a rate
// to render a stored figure — a stored `*Main` value is already the answer, and
// re-converting it at read time is how history silently rewrites itself when
// the dinar moves.
// ---------------------------------------------------------------------------

/**
 * Domain error with a short CODE the action layer maps to a localized message,
 * mirroring BankError / InvoiceError / StockError.
 *
 * `NO_RATE` is the important one: it is thrown rather than defaulting to 1,
 * because a silent 1 is how a $1,000 freight bill becomes 1,000 dinars.
 */
export class FxError extends Error {
  constructor(
    public readonly code:
      | "NO_RATE" // no CurrencyRate row on or before the date for this currency
      | "RATE_REQUIRED" // cross-currency amount arrived without a rate
      | "RATE_NOT_ONE" // a rate other than 1 supplied for a same-currency pair
      | "RATE_INVALID", // unparseable, zero or negative
    public readonly currency?: Currency,
  ) {
    super(code);
    this.name = "FxError";
  }
}

const ONE = new Prisma.Decimal(1);

/** Money precision. Every conversion result lands here; rates do not. */
export function money(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(2);
}

/**
 * The currency the company measures itself in: every cost, price, total and
 * report. The company's own choice (AppSettings.mainCurrency), so nothing names
 * a currency in code: it asks here.
 */
export async function getMainCurrency(): Promise<Currency> {
  return (await getSettings()).mainCurrency;
}

/** The main currency, then every other the company uses. */
export async function getCurrencies(): Promise<[Currency, ...Currency[]]> {
  const { mainCurrency: main, otherCurrencies } = await getSettings();
  return [main, ...otherCurrencies.filter((c) => c !== main)];
}

/** Reads work on the global client or inside a transaction. */
type Db = Prisma.TransactionClient | typeof prisma;

// The rate moment lives in `lib/measure.ts`, so scripts can use it; re-exported
// so every existing import keeps working.
export { rateMoment };

/**
 * A rate into the main currency, the table row it came from and the moment that
 * row took effect (both null for the main currency's 1). The date matters to a
 * display: the rate "in force today" may have been entered weeks ago.
 */
export type RateRow = { id: string | null; rate: Prisma.Decimal; effectiveFrom: Date | null };

/**
 * The rate row in force for `currency` at `date` (see `rateMoment`), skipping
 * any row that has been corrected, or null when there is none. The main currency
 * answers 1 with no row.
 *
 * Every currency has two named rates, cash and bank. A person picks between them
 * in a rate box; anything that has to pick by itself reads the cash one.
 */
export async function rateRowOn(
  currency: Currency,
  date: Date,
  db: Db = prisma,
  type: RateType = "CASH",
): Promise<RateRow | null> {
  if (currency === (await getMainCurrency())) return { id: null, rate: ONE, effectiveFrom: null };

  const row = await db.currencyRate.findFirst({
    where: {
      currency,
      type,
      effectiveFrom: { lte: rateMoment(date) },
      correctedBy: { is: null },
    },
    orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
    select: { id: true, rateToMain: true, effectiveFrom: true },
  });
  return row ? { id: row.id, rate: row.rateToMain, effectiveFrom: row.effectiveFrom } : null;
}

/**
 * Which rate on file `rate` was, cash or bank, or null when it is neither (typed
 * by hand). `slack` is how far apart two rates may be and still be the same one:
 * money already rounded to the cent gives back only roughly the rate it was at.
 */
export async function rateTypeOf(
  currency: Currency,
  rate: Prisma.Decimal,
  date: Date,
  db: Db = prisma,
  slack: Prisma.Decimal | number = 0,
): Promise<RateType | null> {
  if (currency === (await getMainCurrency())) return null;
  for (const type of ["CASH", "BANK"] as const) {
    const row = await rateRowOn(currency, date, db, type);
    if (row && (sameRate(row.rate, rate) || row.rate.minus(rate).abs().lte(rate.abs().times(slack)))) return type;
  }
  return null;
}

/**
 * What one unit of `currency` was worth in the main currency on `date`: the
 * latest row at or before its moment, so a day with no entry inherits
 * yesterday's rather than having none.
 *
 * 1 for the main currency (which never gets a row). Throws `FxError("NO_RATE")`
 * when another currency has no rate on or before the date: refusing to guess is
 * the whole point.
 */
export async function rateOn(currency: Currency, date: Date, db: Db = prisma): Promise<Prisma.Decimal> {
  const row = await rateRowOn(currency, date, db);
  if (!row) throw new FxError("NO_RATE", currency);
  return row.rate;
}

/** The same rate as people say it: this many `currency` to one of the main one. Null with no rate. */
export async function perMainRateOn(
  currency: Currency,
  date: Date,
  db: Db = prisma,
): Promise<Prisma.Decimal | null> {
  const row = await rateRowOn(currency, date, db);
  return row && perMainOf(row.rate);
}

/** Today's rate, for prefilling a form. Same contract as `rateOn`. */
export async function currentRate(currency: Currency, db: Db = prisma): Promise<Prisma.Decimal> {
  return rateOn(currency, new Date(), db);
}

/**
 * The rate on `date`, or null when there is none on or before it.
 *
 * For DISPLAY-ONLY conversions that must not take the page down with them — the
 * statement of account's indicative total, above all. A statement is a legal
 * document about per-currency balances; the main-currency figure at the bottom is
 * a convenience, so a party holding a currency with no rate on file must render
 * the statement and omit that line, not 500. Anything that WRITES a main value
 * uses `rateOn` and lets `NO_RATE` propagate — refusing to guess stays the rule
 * for stored money.
 */
export async function rateOnOrNull(
  currency: Currency,
  date: Date,
  db: Db = prisma,
): Promise<Prisma.Decimal | null> {
  try {
    return await rateOn(currency, date, db);
  } catch (error) {
    if (error instanceof FxError && error.code === "NO_RATE") return null;
    throw error;
  }
}

/**
 * Today's rates the way people say them: this many of each currency to one of
 * the main currency. Null where either side has no rate on file.
 */
export async function perMainRates(db: Db = prisma): Promise<Record<string, string | null>> {
  const now = new Date();
  const entries = await Promise.all(
    CURRENCY_CODES.map(async (code) => [code, (await perMainRateOn(code, now, db))?.toString() ?? null] as const),
  );
  return Object.fromEntries(entries);
}

/**
 * Validate a user-supplied rate against the currency pair.
 *
 * Every cross-currency write goes through this — it is the single guard that
 * replaces the RATE_REQUIRED / CURRENCY_MISMATCH checks copy-pasted across
 * banking and invoices.
 *
 *   from === to   → 1. A supplied rate is accepted only if it IS 1; anything
 *                   else is a form bug or a user misreading the field, and
 *                   silently ignoring it would post the wrong number.
 *   from !== to   → the supplied rate, which must be present and positive.
 */
export function resolveRate(from: Currency, to: Currency, supplied?: string | null): Prisma.Decimal {
  if (from === to) {
    if (supplied === undefined || supplied === null || supplied === "") return ONE;
    const rate = parseRate(supplied);
    if (!rate.equals(ONE)) throw new FxError("RATE_NOT_ONE", from);
    return ONE;
  }
  if (supplied === undefined || supplied === null || supplied === "") {
    throw new FxError("RATE_REQUIRED", from);
  }
  return parseRate(supplied);
}

function parseRate(supplied: string): Prisma.Decimal {
  let rate: Prisma.Decimal;
  try {
    rate = new Prisma.Decimal(supplied);
  } catch {
    throw new FxError("RATE_INVALID");
  }
  if (!rate.isFinite() || rate.lte(0)) throw new FxError("RATE_INVALID");
  return rate;
}

/**
 * How far a supplied rate strays from the day's rate, as a fraction (0.2 = 20%).
 * Null when there is no daily rate to compare against. The forms warn — never
 * block — above 20%: it catches `94` typed for `9.4` without getting in the way
 * of a genuinely negotiated rate, which is the normal case here.
 */
export const RATE_DEVIATION_WARN = 0.2;

export function rateDeviation(
  supplied: Prisma.Decimal | string,
  daily: Prisma.Decimal | string | null | undefined,
): number | null {
  if (daily === null || daily === undefined || daily === "") return null;
  const a = new Prisma.Decimal(supplied);
  const b = new Prisma.Decimal(daily);
  if (!a.isFinite() || !b.isFinite() || b.isZero()) return null;
  return a.minus(b).abs().div(b).toNumber();
}
