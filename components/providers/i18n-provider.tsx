"use client";

import { createContext, useContext } from "react";
import type { Direction, Locale } from "@/lib/i18n/config";
import { CURRENCY_CODES, type CurrencyCode } from "@/lib/currencies";
import type { Calendar } from "@/lib/calendar/config";
import type { Dictionary } from "@/lib/i18n/dictionaries/en";

type I18nContextValue = {
  locale: Locale;
  dir: Direction;
  dict: Dictionary;
  /**
   * The viewer's calendar. Here rather than passed as a prop for the same
   * reason the locale is: a Client Component that renders a date is usually
   * several levels below the page that could resolve it, and threading it
   * through those levels is the churn this provider exists to absorb.
   */
  calendar: Calendar;
  /** The currency costs, prices and totals are in — what a new record opens on. */
  mainCurrency: CurrencyCode;
  /** The main currency, then every other the company uses. Left out, all of them. */
  currencies?: CurrencyCode[];
};

const I18nContext = createContext<I18nContextValue | null>(null);

/**
 * Makes the active locale, direction, and dictionary available to Client
 * Components. The value is resolved on the server (in the root layout) and
 * passed down, so there is no client-side loading flash.
 */
export function I18nProvider({
  value,
  children,
}: {
  value: I18nContextValue;
  children: React.ReactNode;
}) {
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within an <I18nProvider>");
  }
  return ctx;
}

/** The main currency, for a form's default and its labels. */
export function useMainCurrency(): CurrencyCode {
  return useI18n().mainCurrency;
}

/** The currencies to offer. One means there is no choice, so no currency box is shown. */
export function useCurrencies(): CurrencyCode[] {
  return useI18n().currencies ?? CURRENCY_CODES;
}

/** Convenience hook for a Client Component that renders a date. */
export function useCalendar(): Calendar {
  return useI18n().calendar;
}

/** Convenience hook for components that only need the translation strings. */
export function useDict(): Dictionary {
  return useI18n().dict;
}
