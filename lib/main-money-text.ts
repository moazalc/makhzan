import { formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";

/**
 * An amount with its main value first: "USD 20.00 (LYD 100.00)". For Client
 * Components, which cannot load the Decimal version in components/ui/money-pair;
 * for display only, never for a figure that is saved.
 *
 * `perMain` is "1 main = N of `currency`"; null (no rate on file) leaves the
 * amount as it is rather than guessing.
 */
export function moneyWithMain(
  amount: number | string,
  currency: string,
  mainCurrency: string,
  perMain: number | null,
  locale: Locale,
): string {
  const own = formatMoney(amount, currency, locale);
  if (currency === mainCurrency || !perMain) return own;
  return `${formatMoney(Number(amount) / perMain, mainCurrency, locale)} (${own})`;
}
