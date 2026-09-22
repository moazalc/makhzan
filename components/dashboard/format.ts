import type { Locale } from "@/lib/i18n/config";

/**
 * "2026-09" as a month name. Report months are Gregorian civil months (see
 * lib/reports/period.ts), so this renders the Gregorian name regardless of the
 * calendar preference — a Hijri label on a Gregorian bucket would name the
 * wrong span of days.
 */
export function monthName(
  month: string,
  locale: Locale,
  style: "short" | "long" = "long",
): string {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    month: style,
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** "{n} days late" with its placeholders filled. */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}
