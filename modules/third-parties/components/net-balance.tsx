import type { Prisma } from "@/lib/generated/prisma/client";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Locale } from "@/lib/i18n/config";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";

const sides = {
  en: en.thirdParties.statement.balanceSide,
  ar: ar.thirdParties.statement.balanceSide,
};

/** The side a signed one-table balance falls on; null when it is settled. */
export function netSide(balance: Prisma.Decimal) {
  if (balance.isZero()) return null;
  return balance.lessThan(0) ? ("PAYABLE" as const) : ("RECEIVABLE" as const);
}

/**
 * A balance on a one-table (NET) statement: the figure without its sign, and
 * the side it falls on named beside it — "12,806 you owe". A minus sign is the
 * one thing this layout exists to spare the reader. Green and red agree with
 * the words, the same pairing as the rest of the statement.
 */
export function NetBalance({
  balance,
  currency,
  locale,
  className,
}: {
  balance: Prisma.Decimal;
  currency: string;
  locale: Locale;
  className?: string;
}) {
  const side = netSide(balance);
  return (
    <span
      className={cn(
        "whitespace-nowrap",
        side === "RECEIVABLE" && "text-success",
        side === "PAYABLE" && "text-destructive",
        className,
      )}
    >
      {formatMoney(balance.abs(), currency, locale)}
      {side && <span className="ms-1.5 text-xs font-normal">{sides[locale][side]}</span>}
    </span>
  );
}
