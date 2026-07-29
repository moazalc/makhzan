// Formatting helpers shared by Server Components (list cells, detail pages) and,
// where needed, client code. Prisma `Decimal` values are objects with a
// `toString()` — non-serializable across the server→client boundary — so this
// module centralizes both turning them into a readable string for display and
// flattening them to a plain string for props (see `decimalToString`).

import type { Prisma } from "@/lib/generated/prisma/client";
import type { Locale } from "@/lib/i18n/config";
import { getCurrency } from "@/lib/currencies";

type DecimalLike = Prisma.Decimal | number | string | null | undefined;

/** Plain-string form of a Decimal for crossing to Client Components ("" when empty). */
export function decimalToString(value: DecimalLike): string {
  if (value === null || value === undefined) return "";
  return value.toString();
}

/**
 * Numeric form of a Decimal, for consumers that need a real number rather than
 * a rendered string — the spreadsheet exports, above all, where a money cell
 * must arrive as a number so Excel can sum it. Returns null for empty or
 * unparseable input, which the writers turn into an empty cell.
 */
export function decimalToNumber(value: DecimalLike): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value.toString());
  return Number.isFinite(n) ? n : null;
}

/**
 * Localized number for display. Returns the given `empty` placeholder for
 * null/undefined/unparseable values. Kept locale-aware now; money/currency
 * formatting is deferred (architecture §11).
 */
export function formatNumber(
  value: DecimalLike,
  locale: Locale = "en",
  { empty = "—", maximumFractionDigits = 2 }: { empty?: string; maximumFractionDigits?: number } = {},
): string {
  if (value === null || value === undefined || value === "") return empty;
  const n = typeof value === "number" ? value : Number(value.toString());
  if (!Number.isFinite(n)) return empty;
  return new Intl.NumberFormat(locale === "ar" ? "ar" : "en", {
    maximumFractionDigits,
  }).format(n);
}

/**
 * Localized money. Renders the amount with its currency's fixed decimals and
 * the ISO code always prefixed — e.g. `USD 120.00`, `LYD 1,250.00` — so a value
 * is never ambiguous about which currency it's in. The code goes first (not
 * Intl's locale-dependent position) so amounts line up consistently in tables.
 * Returns `empty` for null/undefined/unparseable input.
 */
export function formatMoney(
  value: DecimalLike,
  currencyCode: string | null | undefined,
  locale: Locale = "en",
  { empty = "—" }: { empty?: string } = {},
): string {
  if (value === null || value === undefined || value === "") return empty;
  const n = typeof value === "number" ? value : Number(value.toString());
  if (!Number.isFinite(n)) return empty;
  const currency = getCurrency(currencyCode);
  const amount = new Intl.NumberFormat(locale === "ar" ? "ar" : "en", {
    minimumFractionDigits: currency.decimals,
    maximumFractionDigits: currency.decimals,
  }).format(n);
  return `${currency.code} ${amount}`;
}
