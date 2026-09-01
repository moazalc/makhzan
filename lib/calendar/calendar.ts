import { cookies } from "next/headers";
import { isCalendar, CALENDAR_COOKIE, type Calendar } from "./config";
import { preferredCalendar } from "@/lib/preferences";

/**
 * Resolve the active calendar for the current request. Server-only.
 *
 * Same resolution order as the locale (lib/i18n/locale.ts) and the theme: the
 * cookie is the fast path, and only its absence costs a lookup of
 * UserPreference → AppSettings → the hardcoded default.
 */
export async function getCalendar(): Promise<Calendar> {
  const store = await cookies();
  const value = store.get(CALENDAR_COOKIE)?.value;
  if (isCalendar(value)) return value;
  return preferredCalendar();
}
