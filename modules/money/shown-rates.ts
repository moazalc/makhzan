import "server-only";
import { rateRowOn } from "@/lib/fx";
import { CURRENCY_CODES } from "@/lib/currencies";
import type { ShownRates } from "@/lib/cross-rate";

/**
 * The rate in force for every currency on `date`, with the day it was entered:
 * what every rate box opens on. Ungated, like the rate list's other readers: it
 * is the same fact for everyone, and the form that uses it checks its own right.
 */
export async function shownRates(date: Date = new Date()): Promise<ShownRates> {
  const entries = await Promise.all(
    CURRENCY_CODES.map(async (code) => {
      const row = await rateRowOn(code, date);
      return [
        code,
        row && { rate: row.rate.toString(), since: row.effectiveFrom?.toISOString() ?? null },
      ] as const;
    }),
  );
  return Object.fromEntries(entries);
}
