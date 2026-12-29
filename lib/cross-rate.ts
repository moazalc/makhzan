import { formatNumber } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
// "1 `from` = N `to`", from each currency's stored rate. Client-safe and pure.

export type ShownRate = {
  /** The cash rate: what a rate box opens on. */
  rate: string;
  since: string | null;
  /** The bank (مصرف) rate to pick instead; absent where none is on file. */
  bank?: { rate: string; since: string | null } | null;
};
/** Today's rates per currency (into the main one) and when they were entered. */
export type ShownRates = Record<string, ShownRate | null>;

/** Null when either side has no rate: never a silent 1. */
export function crossRate(rates: ShownRates, from: string, to: string): ShownRate | null {
  const a = rates[from];
  const b = rates[to];
  if (!a || !b || !(Number(a.rate) > 0) || !(Number(b.rate) > 0)) return null;
  const over = (x: Quoted, y: Quoted) => ({
    rate: String(Number((Number(x.rate) / Number(y.rate)).toPrecision(12))),
    // As old as the older of the two it is made of.
    since: [x.since, y.since].filter((d): d is string => d !== null).sort()[0] ?? null,
  });
  // The main currency has no bank rate of its own; a pair has one if either side does.
  return { ...over(a, b), bank: a.bank || b.bank ? over(a.bank ?? a, b.bank ?? b) : null };
}
type Quoted = { rate: string; since: string | null };

/** "1 USD = 7.3 LYD", quoted whichever way round reads as the bigger number. */
export function quoteRate(from: string, to: string, rate: number, locale: Locale, digits = 4): string {
  const flip = rate < 1;
  const shown = formatNumber(String(flip ? 1 / rate : rate), locale, { maximumFractionDigits: digits });
  return flip ? `1 ${to} = ${shown} ${from}` : `1 ${from} = ${shown} ${to}`;
}

/** The same without a locale, for a printed voucher: "1 USD = 7.3 LYD". */
export function quotePlain(from: string, to: string, rate: number): string {
  const flip = rate < 1;
  const shown = String(Number((flip ? 1 / rate : rate).toPrecision(7)));
  return flip ? `1 ${to} = ${shown} ${from}` : `1 ${from} = ${shown} ${to}`;
}

/**
 * The rate two amounts were exchanged at, as someone would have said it: the
 * shortest number that gives those amounts. 690.00 for 93.24 was agreed at 7.4;
 * dividing the rounded cents says 7.4003.
 */
export function agreedRate(from: number, to: number): number {
  const flip = to < from;
  const [big, small] = flip ? [from, to] : [to, from];
  for (let digits = 0; digits <= 6; digits++) {
    const rate = Number((big / small).toFixed(digits));
    const back = flip ? big / rate : small * rate;
    if (rate > 0 && Math.abs(back - (flip ? small : big)) < 0.00501) return flip ? 1 / rate : rate;
  }
  return to / from;
}
