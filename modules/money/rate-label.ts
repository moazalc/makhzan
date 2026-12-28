import type { RateType } from "@/lib/generated/prisma/client";
import type { Dictionary } from "@/lib/i18n/dictionaries";

/**
 * "Cash 7.00" / "Bank (مصرف) 7.50" / "Cash 4.8363" — the one way a document
 * names the rate a dollar was converted at. At least two decimals and at most
 * six (a rate's own precision), trailing zeros past the second trimmed, so the
 * printed amount equals the amount × the printed rate. Only payments from
 * when there were two dollar rates name one; the rest are just the number.
 */
export function rateLabel(type: RateType | null, rate: string, dict: Dictionary): string {
  const t = dict.money.rates;
  if (type === null) return rateDigits(rate);
  return `${type === "BANK" ? t.typeBank : t.typeCash} ${rateDigits(rate)}`;
}

function rateDigits(rate: string): string {
  const fixed = Number(rate).toFixed(6);
  return fixed.replace(/(\.\d{2}\d*?)0+$/, "$1");
}
