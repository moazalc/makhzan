import { Prisma } from "@/lib/generated/prisma/client";
import type { Locale } from "@/lib/i18n/config";
import { quoteRate } from "@/lib/cross-rate";
import { formatMoney } from "@/lib/format";
import { totalInMain, worthInMain } from "@/lib/main-money";
import { cn } from "@/lib/utils";

const { Decimal } = Prisma;

/** The part of a page's CellContext money needs. */
export type MoneyContext = { locale: Locale; mainCurrency: string; perMain: Record<string, string | null> };

/**
 * An amount and what it is worth in the main currency. An amount already in the
 * main currency is one figure. Otherwise the main value leads and the amount
 * that really moved sits under it, or the other way round (`lead="own"`) where
 * the money itself is the subject: an account, a movement, a transfer.
 *
 * `main` null means no rate was on file, and shows as a dash, never as a guess.
 */
export function MoneyPair({
  amount,
  currency,
  main,
  ctx,
  lead = "main",
  sign = "",
  rate,
  className,
}: {
  amount: Prisma.Decimal | string | number;
  currency: string;
  main: Prisma.Decimal | string | null;
  ctx: { locale: Locale; mainCurrency: string };
  lead?: "main" | "own";
  sign?: string;
  /** The rate between the two, said under them. */
  rate?: string | null;
  className?: string;
}) {
  const own = sign + formatMoney(amount, currency, ctx.locale);
  if (currency === ctx.mainCurrency) {
    return <span className={cn("whitespace-nowrap tabular-nums", className)}>{own}</span>;
  }
  const worth = main == null ? "—" : sign + formatMoney(main, ctx.mainCurrency, ctx.locale);
  const [first, second] = lead === "main" ? [worth, own] : [own, main == null ? "—" : `≈ ${worth}`];
  return (
    <span data-money="pair" className={cn("inline-flex flex-col whitespace-nowrap tabular-nums", className)}>
      <span>{first}</span>
      <span className="text-xs font-normal text-muted-foreground">{second}</span>
      {rate && <span className="text-xs font-normal text-muted-foreground">{rate}</span>}
    </span>
  );
}

/** "≈ 1,400.00 LYD" and the rate it was looked at with, under a purchase's total. */
export function ShownIn({
  amount,
  doc,
  ctx,
}: {
  amount: Prisma.Decimal | string | number;
  doc: { currency: string; shownCurrency: string | null; shownRate: Prisma.Decimal | null };
  ctx: { locale: Locale };
}) {
  if (!doc.shownCurrency || !doc.shownRate) return null;
  return (
    <span data-money="own" className="block text-xs font-normal text-muted-foreground tabular-nums">
      <span className="whitespace-nowrap">
        ≈ {formatMoney(new Decimal(amount).times(doc.shownRate), doc.shownCurrency, ctx.locale)}
      </span>{" "}
      · <bdi dir="ltr" className="whitespace-nowrap">{quoteRate(doc.currency, doc.shownCurrency, doc.shownRate.toNumber(), ctx.locale)}</bdi>
    </span>
  );
}

/**
 * Per-currency balances as one main-currency figure, with the other currencies
 * listed under it. `main` is the total when the caller knows it at frozen rates;
 * otherwise today's rates are used.
 */
export function MainTotal({
  lines,
  main,
  ctx,
  className,
}: {
  lines: { currency: string; total: Prisma.Decimal | string }[];
  main?: Prisma.Decimal | null;
  ctx: MoneyContext;
  className?: string;
}) {
  const total = main === undefined ? totalInMain(lines, ctx.perMain) : main;
  const held = lines.filter((l) => l.currency !== ctx.mainCurrency && !new Decimal(l.total).isZero());
  return (
    <span data-money="pair" className={cn("inline-flex flex-col whitespace-nowrap tabular-nums", className)}>
      <span>{formatMoney(total, ctx.mainCurrency, ctx.locale)}</span>
      {held.length > 0 &&
        lines
          .filter((l) => !new Decimal(l.total).isZero())
          .map((l) => (
            <span key={l.currency} className="text-xs font-normal text-muted-foreground">
              {formatMoney(l.total, l.currency, ctx.locale)}
            </span>
          ))}
    </span>
  );
}

/** The same rule inside a sentence: the main value, then what it really is in brackets. */
export function moneyText(
  amount: Prisma.Decimal | string,
  currency: string,
  ctx: MoneyContext,
  main: Prisma.Decimal | string | null = worthInMain(amount, ctx.perMain[currency]),
): string {
  const own = formatMoney(amount, currency, ctx.locale);
  if (currency === ctx.mainCurrency || main == null) return own;
  return `${formatMoney(main, ctx.mainCurrency, ctx.locale)} (${own})`;
}
