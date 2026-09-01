// Calendar configuration — safe to import from both server and client code.
//
// Sits beside lib/theme/config.ts and lib/i18n/config.ts because it is the
// third member of the same family: a display preference resolved
// cookie → UserPreference → AppSettings → hardcoded default.
//
// Nothing is ever STORED in a Hijri calendar. Every date column stays a
// timestamp; this only decides how one is rendered, which is why switching the
// variant below is a one-line change and never a migration.

export const calendars = ["gregorian", "hijri", "dual"] as const;
export type Calendar = (typeof calendars)[number];

export const defaultCalendar: Calendar = "gregorian";

/** Cookie that persists the user's chosen calendar. */
export const CALENDAR_COOKIE = "makhzan_calendar";

/**
 * The Hijri variant, in ONE place.
 *
 * `islamic-umalqura` is the civil Umm al-Qura calendar. The other ICU variants
 * (`islamic`, `islamic-civil`, `islamic-tbla`) can land a day either side of it
 * on a given month, and which one a business considers correct is a local
 * question rather than a technical one. Because no Hijri value is ever
 * persisted, changing this constant re-renders history and migrates nothing.
 */
export const HIJRI_CALENDAR = "islamic-umalqura";

export function isCalendar(value: string | undefined | null): value is Calendar {
  return !!value && (calendars as readonly string[]).includes(value);
}
