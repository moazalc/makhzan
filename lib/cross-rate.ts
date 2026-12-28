import { formatNumber } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
// "1 `from` = N `to`", from each currency's stored rate. Client-safe and pure.

export type ShownRate = { rate: string; since: string | null };
/** Today's rate per currency (into the main one) and when it was entered. */
export type ShownRates = Record<string, ShownRate | null>;

/** Null when either side has no rate: never a silent 1. */
export function crossRate(rates: ShownRates, from: string, to: string): ShownRate | null {
  const a = rates[from];
  const b = rates[to];
  if (!a || !b || !(Number(a.rate) > 0) || !(Number(b.rate) > 0)) return null;
  // As old as the older of the two it is made of.
  const since = [a.since, b.since].filter((d): d is string => d !== null).sort()[0] ?? null;
  return { rate: String(Number((Number(a.rate) / Number(b.rate)).toPrecision(12))), since };
}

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
