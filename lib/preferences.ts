import "server-only";
import { cache } from "react";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/rbac/session";
import { defaultLocale, isLocale, type Locale } from "@/lib/i18n/config";
import { defaultTheme, isTheme, type Theme } from "@/lib/theme/config";
import { defaultCalendar, isCalendar, type Calendar } from "@/lib/calendar/config";
import {
  DEFAULT_CATALOG_PROFILE,
  isCatalogProfile,
  type CatalogProfile,
} from "@/lib/catalog-profile";

// ---------------------------------------------------------------------------
// Locale/theme resolution below the cookie (spec §4.4).
//
//   cookie → UserPreference → AppSettings → hardcoded default
//
// The cookie is the fast path and stays first: it is read in the root layout on
// every request, and a database round-trip there would tax every page for a
// value that changes about twice a year. This module is only consulted when
// there is NO cookie — a new device, or a cleared browser — which is exactly
// the case that used to silently fall back to English.
//
// Deliberately talks to Prisma directly instead of calling
// modules/settings/service.getSettings(): that module imports lib/command,
// which imports the audit and event machinery, and lib/i18n/locale.ts sits far
// enough underneath all of it that the import cycle is a real risk. Two
// columns' worth of duplication is the cheaper trade.
// ---------------------------------------------------------------------------

type Fallbacks = { locale: Locale; theme: Theme; calendar: Calendar };

/**
 * cache()d per request: the layout asks for the locale and the theme
 * separately, and neither should cost its own pair of queries.
 */
const resolveFallbacks = cache(async (): Promise<Fallbacks> => {
  const user = await getCurrentUser();

  const [preference, settings] = await Promise.all([
    user
      ? prisma.userPreference.findUnique({
          where: { userId: user.id },
          select: { locale: true, theme: true, calendar: true },
        })
      : null,
    prisma.appSettings.findUnique({
      where: { id: "app" },
      select: { defaultLocale: true, defaultTheme: true, defaultCalendar: true },
    }),
  ]);

  return {
    locale: firstLocale(preference?.locale, settings?.defaultLocale),
    theme: firstTheme(preference?.theme, settings?.defaultTheme),
    calendar: firstCalendar(preference?.calendar, settings?.defaultCalendar),
  };
});

export async function preferredLocale(): Promise<Locale> {
  return (await resolveFallbacks()).locale;
}

export async function preferredTheme(): Promise<Theme> {
  return (await resolveFallbacks()).theme;
}

export async function preferredCalendar(): Promise<Calendar> {
  return (await resolveFallbacks()).calendar;
}

/**
 * The same resolution for a NAMED user rather than the current viewer, and
 * without the cookie step — for work that happens outside a request the user
 * made. Password reset is the first case (spec §7.1): Better Auth hands
 * `sendResetPassword` a user and no request context, so the only honest source
 * for the email's language is what that user stored.
 *
 * Not cache()d: each call is a different user, and the callers are one-shot.
 */
export async function localeForUser(userId: string): Promise<Locale> {
  const [preference, settings] = await Promise.all([
    prisma.userPreference
      .findUnique({ where: { userId }, select: { locale: true } })
      .catch(() => null),
    prisma.appSettings
      .findUnique({ where: { id: "app" }, select: { defaultLocale: true } })
      .catch(() => null),
  ]);

  return firstLocale(preference?.locale, settings?.defaultLocale);
}

function firstLocale(...values: (string | null | undefined)[]): Locale {
  for (const value of values) if (isLocale(value)) return value;
  return defaultLocale;
}

function firstTheme(...values: (string | null | undefined)[]): Theme {
  for (const value of values) if (isTheme(value)) return value;
  return defaultTheme;
}

function firstCalendar(...values: (string | null | undefined)[]): Calendar {
  for (const value of values) if (isCalendar(value)) return value;
  return defaultCalendar;
}


/**
 * The calendar for PRINTED documents. Company-wide on purpose: an invoice is
 * the company's paper, and a document that renders differently depending on
 * which clerk pressed Print is a document two people can disagree about.
 * Deliberately skips UserPreference — that omission is the feature.
 */
export const documentCalendar = cache(async (): Promise<Calendar> => {
  const settings = await prisma.appSettings.findUnique({
    where: { id: "app" },
    select: { documentCalendar: true },
  });
  return isCalendar(settings?.documentCalendar) ? settings.documentCalendar : defaultCalendar;
});

/**
 * The install's catalogue profile (lib/catalog-profile.ts). Read straight off
 * the row like documentCalendar(): getDictionary() consults it on every page —
 * the sign-in page included — so it can carry no permission check and must not
 * need a session.
 */
export const catalogProfile = cache(async (): Promise<CatalogProfile> => {
  const settings = await prisma.appSettings.findUnique({
    where: { id: "app" },
    select: { catalogProfile: true },
  });
  return isCatalogProfile(settings?.catalogProfile) ? settings.catalogProfile : DEFAULT_CATALOG_PROFILE;
});
