import { Prisma } from "@/lib/generated/prisma/browser";
import type { Currency } from "@/lib/generated/prisma/browser";

// ---------------------------------------------------------------------------
// The arithmetic of a manual journal entry, pure and client-safe: the form
// shows the gap live with it and the server posts the same numbers (plan
// Decisions 2 and 4). No server imports here.
// ---------------------------------------------------------------------------

export type ManualLine = {
  accountId: string;
  side: "DEBIT" | "CREDIT";
  amount: string;
  currency: Currency;
  rate: string;
};

/** The browser build of Prisma exports Decimal as a value only. */
export type Decimal = InstanceType<typeof Prisma.Decimal>;

const HALF_CENT = new Prisma.Decimal("0.005");

function positive(value: string): Decimal | null {
  const v = value.trim();
  if (v === "") return null;
  try {
    const d = new Prisma.Decimal(v);
    return d.isFinite() && d.gt(0) ? d : null;
  } catch {
    return null;
  }
}

/**
 * The USD value of a line, rounded half-up to cents: `amount ÷ rate`, where
 * rate is units of the line's currency per USD. A USD line ignores the rate.
 * Null when the amount, or the rate of a non-USD line, is not a positive number.
 */
export function lineUsd(l: Pick<ManualLine, "amount" | "currency" | "rate">): Decimal | null {
  const amount = positive(l.amount);
  if (!amount) return null;
  if (l.currency === "USD") return amount.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const rate = positive(l.rate);
  if (!rate) return null;
  return amount.div(rate).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function entryTotals(lines: ManualLine[]): {
  debit: Decimal;
  credit: Decimal;
  gap: Decimal;
  balanced: boolean;
} {
  let debit = new Prisma.Decimal(0);
  let credit = new Prisma.Decimal(0);
  let valid = true;
  for (const l of lines) {
    const usd = lineUsd(l);
    if (!usd) {
      valid = false;
      continue;
    }
    if (l.side === "DEBIT") debit = debit.plus(usd);
    else credit = credit.plus(usd);
  }
  const gap = debit.minus(credit);
  const balanced =
    valid &&
    lines.length >= 2 &&
    lines.some((l) => l.side === "DEBIT") &&
    lines.some((l) => l.side === "CREDIT") &&
    gap.abs().lte(HALF_CENT.times(lines.length));
  return { debit, credit, gap, balanced };
}
