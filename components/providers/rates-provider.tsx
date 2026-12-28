"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { crossRate, type ShownRate, type ShownRates } from "@/lib/cross-rate";
import { shownRatesAction } from "@/modules/money/actions";

// Today's rates, once, for every form that has a rate box. In the shell rather
// than threaded through each page, so no form can open on a rate another has
// not, and a new one gets the prefill and its age for nothing.

const RatesContext = createContext<ShownRates>({});

export function RatesProvider({ rates, children }: { rates: ShownRates; children: React.ReactNode }) {
  return <RatesContext.Provider value={rates}>{children}</RatesContext.Provider>;
}

export function useShownRates(): ShownRates {
  return useContext(RatesContext);
}

/** The rates in force on `date`, or today's while none is picked. */
export function useRatesOn(date?: string): ShownRates {
  const today = useShownRates();
  const [dated, setDated] = useState<{ date: string; rates: ShownRates } | null>(null);
  useEffect(() => {
    if (!date) return;
    let live = true;
    shownRatesAction(date).then((rates) => {
      if (live && rates) setDated({ date, rates });
    });
    return () => {
      live = false;
    };
  }, [date]);
  return date && dated?.date === date ? dated.rates : today;
}

/**
 * "1 `from` = N `to`" to prefill a rate box with, and when it was entered. Once
 * the form's date is picked it is the rate in force on that day, so a payment
 * typed in late does not open on today's.
 */
export function useDailyRate(from: string, to: string, date?: string): ShownRate | null {
  return crossRate(useRatesOn(from === to ? undefined : date), from, to);
}
