// The currencies the app supports. Single source of truth for the currency
// dropdowns, the Zod enums, the filter option lists and money formatting
// (see `formatMoney` in lib/format.ts).
//
// `CurrencyCode` is structurally the Prisma `Currency` enum — the assertion at
// the bottom of this file fails to compile if the two drift, so adding a
// currency means editing `prisma/schema/money.prisma` and this list together.
//
// `decimals` is how many fraction digits we render — note LYD is officially 3
// (milliemes) but we use 2 by product decision, so we override Intl's default.

import type { Currency as PrismaCurrency } from "@/lib/generated/prisma/enums";

export type CurrencyCode = PrismaCurrency;

export type Currency = {
  code: CurrencyCode;
  decimals: number;
  /** English display name (for the dropdown). */
  nameEn: string;
  /** Arabic display name (for the dropdown). */
  nameAr: string;
  /** Short Arabic symbol, for filter chips and other tight labels. */
  symbolAr: string;
};

// Order matters: the first entry leads the dropdown and is the default.
// `satisfies` (not `:`) so the literal codes survive for the drift check below.
export const CURRENCIES = [
  { code: "LYD", decimals: 2, nameEn: "Libyan Dinar", nameAr: "دينار ليبي", symbolAr: "د.ل" },
  { code: "USD", decimals: 2, nameEn: "US Dollar", nameAr: "دولار أمريكي", symbolAr: "$" },
  { code: "AED", decimals: 2, nameEn: "UAE Dirham", nameAr: "درهم إماراتي", symbolAr: "د.إ" },
] as const satisfies readonly Currency[];

export const CURRENCY_CODES = CURRENCIES.map((c) => c.code) as [
  CurrencyCode,
  ...CurrencyCode[],
];

// The app-wide default currency. Single source of truth — the DB column
// defaults (Prisma `@default`) are kept in step with this by migration. This is
// the *fallback*, not the books' currency: that is AppSettings.baseCurrency,
// read through `getBaseCurrency()` in lib/fx.ts.
export const DEFAULT_CURRENCY: CurrencyCode = "LYD";

const BY_CODE = new Map(CURRENCIES.map((c) => [c.code, c]));

/** Thrown by `getCurrency` for a code that is not in `CURRENCIES`. */
export class UnknownCurrencyError extends Error {
  constructor(readonly code: string) {
    super(`UNKNOWN_CURRENCY: ${code}`);
    this.name = "UnknownCurrencyError";
  }
}

export function isCurrencyCode(code: unknown): code is CurrencyCode {
  return typeof code === "string" && BY_CODE.has(code as CurrencyCode);
}

/**
 * Look up a currency by code.
 *
 * Throws on an unrecognized code. It used to fall back to LYD, which meant a
 * bad code rendered as dinars and nothing said so — in a financial app the
 * wrong currency label is a wrong number. Null/undefined is different: it means
 * "unspecified", and yields the default so a value with no currency of its own
 * (a base-denominated figure) still formats.
 */
export function getCurrency(code: string | null | undefined): Currency {
  if (code === null || code === undefined || code === "") {
    return BY_CODE.get(DEFAULT_CURRENCY)!;
  }
  const found = BY_CODE.get(code as CurrencyCode);
  if (!found) throw new UnknownCurrencyError(code);
  return found;
}

// Compile-time drift guard: every member of the Prisma `Currency` enum has an
// entry in CURRENCIES above. Adding one to money.prisma without adding it here
// stops the build rather than producing a dropdown that silently omits it.
type _Missing = Exclude<PrismaCurrency, (typeof CURRENCIES)[number]["code"]>;
const _noneMissing: [_Missing] extends [never] ? true : ["missing currency:", _Missing] = true;
void _noneMissing;
