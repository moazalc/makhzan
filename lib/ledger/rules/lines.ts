import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { RuleError, type AccountRef, type RuleLine } from "./types";

const ONE = new Prisma.Decimal(1);

export type Held = { amount: Prisma.Decimal; currency: Currency; rate: Prisma.Decimal };
export type Tags = Pick<RuleLine, "counterpartyId" | "productId" | "bankAccountId">;

/** 2 dp, half up. */
export function cents(d: Prisma.Decimal): Prisma.Decimal {
  return d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function requireUsd(v: Prisma.Decimal | null | undefined, what: string): Prisma.Decimal {
  if (v === null || v === undefined) throw new RuleError("MISSING_USD", `${what} has no USD figure`);
  return v;
}

export function requireCost(v: Prisma.Decimal | null | undefined, what: string): Prisma.Decimal {
  if (v === null || v === undefined) throw new RuleError("MISSING_COST", `${what} has no unit cost`);
  return v;
}

/**
 * Units of `currency` per USD: 1 for USD, otherwise usdRate / exchangeRate to
 * 6 places. For the base currency that is the row's usdRate.
 */
export function currencyPerUsd(
  currency: Currency,
  exchangeRate: Prisma.Decimal,
  usdRate: Prisma.Decimal | null,
): Prisma.Decimal {
  if (currency === "USD") return ONE;
  if (usdRate === null || usdRate === undefined) {
    throw new RuleError("MISSING_USD", `${currency} row has no usdRate`);
  }
  return usdRate.div(exchangeRate).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP);
}

function line(side: "debit" | "credit", account: AccountRef, usd: Prisma.Decimal, held: Held, tags?: Tags): RuleLine[] {
  if (usd.isZero()) return [];
  const flip = usd.isNegative();
  return [
    {
      account,
      side: flip ? (side === "debit" ? "credit" : "debit") : side,
      usd: usd.abs(),
      amount: held.amount.abs(),
      currency: held.currency,
      rate: held.rate,
      ...tags,
    },
  ];
}

/** Nothing when `usd` is 0; a negative `usd` becomes a credit of its absolute value. */
export function debit(account: AccountRef, usd: Prisma.Decimal, held: Held, tags?: Tags): RuleLine[] {
  return line("debit", account, usd, held, tags);
}

export function credit(account: AccountRef, usd: Prisma.Decimal, held: Held, tags?: Tags): RuleLine[] {
  return line("credit", account, usd, held, tags);
}

export function usdHeld(usd: Prisma.Decimal): Held {
  return { amount: usd.abs(), currency: "USD", rate: ONE };
}

