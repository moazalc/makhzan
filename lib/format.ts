// Formatting helpers shared by Server Components (list cells, detail pages) and,
// where needed, client code. Prisma `Decimal` values are objects with a
// `toString()` — non-serializable across the server→client boundary — so this
// module centralizes both turning them into a readable string for display and
// flattening them to a plain string for props (see `decimalToString`).

import type { Prisma } from "@/lib/generated/prisma/client";
import type { Locale } from "@/lib/i18n/config";
import { defaultCalendar, HIJRI_CALENDAR, type Calendar } from "@/lib/calendar/config";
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

// --- Dates ------------------------------------------------------------------
//
// The single place a date becomes a string. Every list cell, detail line and
// printed document goes through here, which is what makes the calendar a
// preference rather than a 30-file edit.
//
// The calendar is a RENDERING choice: no Hijri value is ever stored, computed
// with, or compared. Anything that reasons about dates — report period
// boundaries (lib/reports/period.ts), sequence resets, exports — stays on the
// Gregorian calendar and must not call this.

/** A date arriving from Prisma, a form, or JSON. */
type DateLike = Date | string | number | null | undefined;

export type FormatDateOptions = {
  locale: Locale;
  calendar?: Calendar;
  dateStyle?: "short" | "medium" | "long";
  /** Omitted = date only. Time is rendered once, on the primary calendar. */
  timeStyle?: "short" | "medium";
  timeZone?: string;
  empty?: string;
};

/** Joins the two halves of a dual-calendar date. */
const DUAL_SEPARATOR = " — ";

function toDate(value: DateLike): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The BCP-47 tag for one locale rendered in one calendar. */
function tagFor(locale: Locale, hijri: boolean): string {
  const base = locale === "ar" ? "ar" : "en";
  return hijri ? `${base}-u-ca-${HIJRI_CALENDAR}` : base;
}

function render(
  date: Date,
  locale: Locale,
  hijri: boolean,
  { dateStyle, timeStyle, timeZone }: Pick<FormatDateOptions, "dateStyle" | "timeStyle" | "timeZone">,
): string {
  return new Intl.DateTimeFormat(tagFor(locale, hijri), {
    dateStyle,
    ...(timeStyle ? { timeStyle } : {}),
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

/**
 * Localized date. Returns `empty` for null/undefined/unparseable input.
 *
 * In `dual` mode the Gregorian date leads and the Hijri one follows, and a
 * requested time is attached to the leading half only — the clock is the same
 * in both calendars, so printing it twice says nothing and doubles the width.
 */
export function formatDate(value: DateLike, options: FormatDateOptions): string {
  const {
    locale,
    calendar = defaultCalendar,
    dateStyle = "medium",
    timeStyle,
    timeZone,
    empty = "—",
  } = options;

  const date = toDate(value);
  if (!date) return empty;

  const parts = { dateStyle, timeStyle, timeZone };
  if (calendar === "gregorian") return render(date, locale, false, parts);
  if (calendar === "hijri") return render(date, locale, true, parts);

  const primary = render(date, locale, false, parts);
  const secondary = render(date, locale, true, { dateStyle, timeZone });
  return `${primary}${DUAL_SEPARATOR}${secondary}`;
}

/**
 * The list-column form of a date: one calendar rendered, the other available on
 * hover as a `title`.
 *
 * A DataTable's Date column has no room for a dual date inline, and a display
 * preference that silently widens every table is a preference people turn off.
 * The rule is that the hover always shows the calendar you are NOT reading —
 * which makes it useful in `hijri` mode too, where the Gregorian date is what
 * you need to match a row against a bank statement.
 */
export function formatDateCell(
  value: DateLike,
  options: FormatDateOptions,
): { text: string; title: string | undefined } {
  const { locale, calendar = defaultCalendar, dateStyle = "medium", timeStyle, timeZone } = options;

  const date = toDate(value);
  if (!date) return { text: options.empty ?? "—", title: undefined };

  const parts = { dateStyle, timeStyle, timeZone };
  const gregorian = render(date, locale, false, parts);
  const hijri = render(date, locale, true, parts);

  if (calendar === "hijri") return { text: hijri, title: gregorian };
  if (calendar === "dual") return { text: gregorian, title: hijri };
  return { text: gregorian, title: undefined };
}
