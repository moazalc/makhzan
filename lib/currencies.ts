// The currencies the app supports. Single source of truth for the currency
// dropdowns (org base currency, third-party currency, per-product pricing) and
// for money formatting (see `formatMoney` in lib/format.ts).
//
// `decimals` is how many fraction digits we render — note LYD is officially 3
// (milliemes) but we use 2 by product decision, so we override Intl's default.

export type CurrencyCode = "USD" | "LYD" | "AED";

export type Currency = {
  code: CurrencyCode;
  decimals: number;
  /** English display name (for the dropdown). */
  nameEn: string;
  /** Arabic display name (for the dropdown). */
  nameAr: string;
};

// Order matters: the first entry leads the dropdown and is the default.
export const CURRENCIES: readonly Currency[] = [
  { code: "LYD", decimals: 2, nameEn: "Libyan Dinar", nameAr: "دينار ليبي" },
  { code: "USD", decimals: 2, nameEn: "US Dollar", nameAr: "دولار أمريكي" },
  { code: "AED", decimals: 2, nameEn: "UAE Dirham", nameAr: "درهم إماراتي" },
] as const;

export const CURRENCY_CODES = CURRENCIES.map((c) => c.code) as [
  CurrencyCode,
  ...CurrencyCode[],
];

// The app-wide default currency. Single source of truth — the DB column
// defaults (Prisma `@default`) are kept in step with this by migration.
export const DEFAULT_CURRENCY: CurrencyCode = "LYD";

const BY_CODE = new Map(CURRENCIES.map((c) => [c.code, c]));

/** Look up a currency by code; falls back to the default if unknown. */
export function getCurrency(code: string | null | undefined): Currency {
  return (code && BY_CODE.get(code as CurrencyCode)) || BY_CODE.get(DEFAULT_CURRENCY)!;
}
