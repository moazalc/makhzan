import type { RateType } from "@/lib/generated/prisma/client";
import type { Dictionary } from "@/lib/i18n/dictionaries";

/**
 * "Cash 7.00" / "Bank (مصرف) 7.50" — the one way a document names the rate a
 * dollar was converted at. No method (null) reads as cash, the way every
 * payment before Phase 1c does.
 */
export function rateLabel(type: RateType | null, rate: string, dict: Dictionary): string {
  const t = dict.money.rates;
  return `${type === "BANK" ? t.typeBank : t.typeCash} ${Number(rate).toFixed(2)}`;
}
