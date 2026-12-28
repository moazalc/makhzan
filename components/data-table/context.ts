import "server-only";
import { cache } from "react";
import { getCalendar } from "@/lib/calendar/calendar";
import { getMainCurrency, perMainRates } from "@/lib/fx";
import { getLocale } from "@/lib/i18n/locale";
import type { CellContext } from "./types";

/** What every table cell and money figure on a page is rendered with. One lookup per request. */
export const getCellContext = cache(async (): Promise<CellContext> => {
  const [locale, calendar, mainCurrency, perMain] = await Promise.all([
    getLocale(),
    getCalendar(),
    getMainCurrency(),
    perMainRates(),
  ]);
  return { locale, calendar, mainCurrency, perMain };
});
