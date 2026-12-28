import type { Prisma } from "@/lib/generated/prisma/client";
import type { Locale } from "@/lib/i18n/config";

// A balance is debit − credit. It is shown as its size and the side it sits on
// (plan Decision 5); zero sits on neither.
export type Side = "DR" | "CR";

export function sideOf(d: Prisma.Decimal): Side | null {
  if (d.isZero()) return null;
  return d.isNegative() ? "CR" : "DR";
}

const SIDE_LABEL = { DR: { en: "Dr", ar: "مدين" }, CR: { en: "Cr", ar: "دائن" } } as const;

/** A label with its "{currency}" filled in. */
export function inCurrency(label: { en: string; ar: string }, currency: string): { en: string; ar: string } {
  return { en: label.en.replace("{currency}", currency), ar: label.ar.replace("{currency}", currency) };
}

/** A main-currency figure with two decimals, no currency code (the column header names it). */
export function usd(d: Prisma.Decimal, locale: Locale): string {
  return new Intl.NumberFormat(locale === "ar" ? "ar" : "en", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    Number(d.toFixed(2)),
  );
}

/** A balance as its size and side: "120.00 Dr", "120.00 دائن", "0.00". */
export function balance(d: Prisma.Decimal, locale: Locale, currency?: string | null): string {
  const side = sideOf(d);
  const size = currency ? `${currency} ${usd(d.abs(), locale)}` : usd(d.abs(), locale);
  return side ? `${size} ${SIDE_LABEL[side][locale]}` : size;
}
