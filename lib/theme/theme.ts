import { cookies } from "next/headers";
import { isTheme, THEME_COOKIE, type Theme } from "./config";
import { preferredTheme } from "@/lib/preferences";

/**
 * Resolve the active theme for the current request. Server-only.
 *
 * Same resolution order as the locale (see lib/i18n/locale.ts): the cookie is
 * the fast path, and only its absence costs a lookup of
 * UserPreference → AppSettings → the hardcoded default.
 */
export async function getTheme(): Promise<Theme> {
  const store = await cookies();
  const value = store.get(THEME_COOKIE)?.value;
  if (isTheme(value)) return value;
  return preferredTheme();
}
