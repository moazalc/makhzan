import { cookies } from "next/headers";
import { isLocale, LOCALE_COOKIE, type Locale } from "./config";
import { preferredLocale } from "@/lib/preferences";

/**
 * Resolve the active locale for the current request. Server-only.
 *
 * The cookie is the fast path — set by the language toggle, and written from
 * the user's stored preference on sign-in — so the common case costs no query.
 * Only when it's absent (a new device, a cleared browser) do we fall back to
 * UserPreference → AppSettings → the hardcoded default (lib/preferences.ts).
 */
export async function getLocale(): Promise<Locale> {
  const store = await cookies();
  const value = store.get(LOCALE_COOKIE)?.value;
  if (isLocale(value)) return value;
  return preferredLocale();
}
