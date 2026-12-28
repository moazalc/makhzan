import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { RuleError, type AccountRef, type RuleLine } from "./types";

const ONE = new Prisma.Decimal(1);

export type Held = { amount: Prisma.Decimal; currency: Currency; rate: Prisma.Decimal };
export type Tags = Pick<RuleLine, "counterpartyId" | "productId" | "bankAccountId" | "employeeId">;

/** 2 dp, half up. */
export function cents(d: Prisma.Decimal): Prisma.Decimal {
  return d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function requireMain(v: Prisma.Decimal | null | undefined, what: string): Prisma.Decimal {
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
export function currencyPerMain(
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

/**
 * The USD value of `amount` at stored rates, the way lib/measure.ts freezes it:
 * the base value to the cent, then divided by usdRate to the cent.
 */
export function usdOf(
  amount: Prisma.Decimal,
  currency: Currency,
  exchangeRate: Prisma.Decimal,
  usdRate: Prisma.Decimal | null,
): Prisma.Decimal {
  if (currency === "USD") return cents(amount);
  if (usdRate === null || usdRate === undefined) {
    throw new RuleError("MISSING_USD", `${currency} row has no usdRate`);
  }
  return cents(cents(amount.times(exchangeRate)).div(usdRate));
}

/**
 * The booked USD that settling `amount` clears, after `before` of `total` was
 * already settled. A cumulative curve, so instalments that add up to the total
 * clear exactly `bookedMain`.
 */
export function clearedMain(
  bookedMain: Prisma.Decimal,
  total: Prisma.Decimal,
  before: Prisma.Decimal,
  amount: Prisma.Decimal,
): Prisma.Decimal {
  const after = before.plus(amount);
  if (total.lte(0) || amount.lte(0) || before.lt(0) || after.gt(total)) {
    throw new RuleError("INVALID_FACTS", `cannot settle ${amount} after ${before} of ${total}`);
  }
  const c = (x: Prisma.Decimal) => (x.gte(total) ? bookedMain : cents(bookedMain.times(x).div(total)));
  return c(after).minus(c(before));
}

function line(side: "debit" | "credit", account: AccountRef, usd: Prisma.Decimal, held: Held, tags?: Tags): RuleLine[] {
  // A zero USD value still holds its amount: keepCents raises it to a cent, so
  // the books never lose dinars a balance still has (books 2d, Decision 7).
  if (usd.isZero() && held.amount.isZero()) return [];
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

/**
 * Nothing when `usd` and the held amount are both 0; a zero `usd` with an
 * amount stays as a 0.00 line for keepCents. A negative `usd` becomes a credit
 * of its absolute value.
 */
export function debit(account: AccountRef, usd: Prisma.Decimal, held: Held, tags?: Tags): RuleLine[] {
  return line("debit", account, usd, held, tags);
}

export function credit(account: AccountRef, usd: Prisma.Decimal, held: Held, tags?: Tags): RuleLine[] {
  return line("credit", account, usd, held, tags);
}

export function usdHeld(usd: Prisma.Decimal): Held {
  return { amount: usd.abs(), currency: "USD", rate: ONE };
}


const CENT = new Prisma.Decimal("0.01");

/**
 * Raises every 0.00 USD line that holds an amount to one cent, and balances
 * the cents added with one `rounding` line. postRule applies it to every entry.
 */
export function keepCents(lines: RuleLine[]): RuleLine[] {
  let net = new Prisma.Decimal(0); // debit cents added minus credit cents added
  const out = lines.map((l) => {
    if (!l.usd.isZero()) return l;
    net = l.side === "debit" ? net.plus(CENT) : net.minus(CENT);
    return { ...l, usd: CENT };
  });
  return [...out, ...credit({ system: "rounding" }, net, usdHeld(net))];
}
