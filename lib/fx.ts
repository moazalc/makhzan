import "server-only";
import { cache } from "react";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Currency, RateType } from "@/lib/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { CURRENCY_CODES } from "@/lib/currencies";
import { decimalToString } from "@/lib/format";
import { MEASURE_CURRENCY, measureRate, rateMoment } from "@/lib/measure";
import { getSettings } from "@/modules/settings/service";
import { businessDayStart } from "@/lib/reports/period";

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
//   Every time money moves, record what it was worth in base currency THAT DAY,
//   and never recompute it.
//
// So the functions below are for the moment of the WRITE. Nothing reads a rate
// to render a stored figure — a stored `*Base` value is already the answer, and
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
      | "NO_RATE" // no ExchangeRate row on or before the date for this currency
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
 * The books' currency. cache()d per request, like getCurrentUser() — it is read
 * on nearly every money write and it is one unchanging row.
 *
 * Delegates to getSettings() rather than querying again, so a request that
 * touches both policy and FX still costs one query.
 */
export const getBaseCurrency = cache(async (): Promise<Currency> => {
  return (await getSettings()).baseCurrency;
});

/** Reads work on the global client or inside a transaction. */
type Db = Prisma.TransactionClient | typeof prisma;

// The measurement currency and the rate moment live in `lib/measure.ts`, so
// scripts can use them; re-exported so every existing import keeps working.
export { MEASURE_CURRENCY, rateMoment };

/**
 * A rate, the table row it came from and the moment that row took effect (both
 * null for the base currency's 1). The date matters to a display: the rate "in
 * force today" may have been entered weeks ago.
 */
export type RateRow = { id: string | null; rate: Prisma.Decimal; effectiveFrom: Date | null };

/**
 * The rate row in force for `currency` at `date` (see `rateMoment`), skipping
 * any row that has been corrected — or null when there is none. The base
 * currency answers 1 with no row.
 *
 * `type` defaults to CASH: every measurement reads cash rates only, and a bank
 * rate (مصرف) is read only where a customer pays by transfer.
 */
export async function rateRowOn(
  currency: Currency,
  date: Date,
  db: Db = prisma,
  type: RateType = "CASH",
): Promise<RateRow | null> {
  const base = await getBaseCurrency();
  if (currency === base) return { id: null, rate: ONE, effectiveFrom: null };

  const row = await db.exchangeRate.findFirst({
    where: {
      currency,
      type,
      effectiveFrom: { lte: rateMoment(date) },
      correctedBy: { is: null },
    },
    orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
    select: { id: true, rateToBase: true, effectiveFrom: true },
  });
  return row ? { id: row.id, rate: row.rateToBase, effectiveFrom: row.effectiveFrom } : null;
}

/**
 * Today's USD bank rate (مصرف): the latest uncorrected BANK row effective since
 * the business day began, or null. Yesterday's rate is deliberately not
 * "today's": a transfer is refused until today's is entered.
 */
export async function todaysBankRate(
  db: Db = prisma,
  now: Date = new Date(),
): Promise<Prisma.Decimal | null> {
  return bankRateForDay(db, now, now);
}

/**
 * The USD bank rate for a payment dated `on`: the latest uncorrected BANK row
 * entered on `on`'s business day, and not after `now`. Null when that day has
 * none — a bank rate never carries over from an earlier day.
 *
 * Why a whole day rather than "at or before `on`": a payment's date comes from
 * a date picker as UTC midnight (02:00 in Tripoli), so a rate typed in at 09:00
 * the same day would otherwise be missed.
 */
export async function bankRateForDay(
  db: Db = prisma,
  on: Date,
  now: Date = new Date(),
): Promise<Prisma.Decimal | null> {
  const { timezone } = await getSettings();
  const start = businessDayStart(on, timezone);
  // 36h lands safely inside the next day whatever the DST shift, and its own
  // start is the end of this one.
  const nextStart = businessDayStart(new Date(start.getTime() + 36 * 3_600_000), timezone);
  const row = await db.exchangeRate.findFirst({
    where: {
      currency: "USD",
      type: "BANK",
      effectiveFrom: { gte: start, lt: nextStart, lte: now },
      correctedBy: { is: null },
    },
    orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
    select: { rateToBase: true },
  });
  return row?.rateToBase ?? null;
}

/**
 * The rate a row dated `date` measures its base value into USD at
 * (`lib/measure.ts`): its own `exchangeRate` when the row is in USD, else the
 * table USD rate then. Null when no USD rate is on file — a missing measurement
 * leaves the USD columns empty and never blocks the write.
 */
export async function usdRateFor(
  currency: Currency,
  exchangeRate: Prisma.Decimal,
  date: Date,
  db: Db = prisma,
): Promise<Prisma.Decimal | null> {
  if (currency === MEASURE_CURRENCY) return exchangeRate;
  const tableRate = (await rateRowOn(MEASURE_CURRENCY, date, db))?.rate ?? null;
  return measureRate(currency, exchangeRate, tableRate);
}

/**
 * The rate in force for `currency` on `date` — the latest row at or before its
 * moment, so a day with no entry inherits yesterday's rather than having none.
 *
 * Returns 1 for the base currency (which never gets a row). Throws
 * `FxError("NO_RATE")` when a non-base currency has no rate on or before the
 * date: refusing to guess is the whole point.
 */
export async function rateOn(
  currency: Currency,
  date: Date,
  db: Db = prisma,
): Promise<Prisma.Decimal> {
  const row = await rateRowOn(currency, date, db);
  if (!row) throw new FxError("NO_RATE", currency);
  return row.rate;
}

/**
 * Units of `currency` per USD on `date`, from the cash rates, to 6 places:
 * rate(USD) / rate(currency). USD is 1. Null when either rate is missing.
 * Never the bank rate. (Books: manual entries and the month-end revaluation.)
 */
export async function perUsdRateOn(
  currency: Currency,
  date: Date,
  db: Db = prisma,
): Promise<Prisma.Decimal | null> {
  if (currency === "USD") return new Prisma.Decimal(1);
  try {
    const usd = await rateOn("USD", date, db);
    const own = await rateOn(currency, date, db);
    return usd.div(own).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP);
  } catch (e) {
    if (e instanceof FxError && e.code === "NO_RATE") return null;
    throw e;
  }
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
 * document about per-currency balances; the base figure at the bottom is a
 * convenience, so a party holding a currency with no rate on file must render
 * the statement and omit that line, not 500. Anything that WRITES a base amount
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
 * Today's rate, or null when there isn't one — for a form that wants to prefill
 * if it can and leave the field empty (for the user to type) if it can't.
 * Service code should use `rateOn`/`currentRate` and let the error propagate.
 */
export async function currentRateOrNull(
  currency: Currency,
  db: Db = prisma,
): Promise<Prisma.Decimal | null> {
  try {
    return await currentRate(currency, db);
  } catch (error) {
    if (error instanceof FxError && error.code === "NO_RATE") return null;
    throw error;
  }
}

/**
 * Today's rate for every currency, keyed by code — what a form needs to prefill
 * a rate field and to derive a cross rate between two non-base currencies.
 * Null where no rate is on file, which the field surfaces rather than hides.
 *
 * Ungated, like `getBaseCurrency`: it is the same FX fact for everyone, and the
 * module query that calls it does the permission check. That is what lets the
 * banking transfer screen and the invoice payment dialog share one answer
 * instead of each growing its own.
 */
export async function dailyRates(db: Db = prisma): Promise<Record<string, string | null>> {
  const base = await getBaseCurrency();
  const entries = await Promise.all(
    CURRENCY_CODES.map(async (code) => {
      if (code === base) return [code, "1"] as const;
      return [code, decimalToString(await currentRateOrNull(code, db))] as const;
    }),
  );
  return Object.fromEntries(entries.map(([code, rate]) => [code, rate || null]));
}

/** Pure. amount × rate, rounded to money precision. */
export function toBase(amount: Prisma.Decimal, rate: Prisma.Decimal): Prisma.Decimal {
  return money(amount.mul(rate));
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
