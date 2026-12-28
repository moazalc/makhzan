import { Prisma } from "@/lib/generated/prisma/client";

// ---------------------------------------------------------------------------
// What the money in another-currency account cost, in the main currency
// (docs/superpowers/specs/2026-12-28-main-currency-design.md, R7).
//
// Money comes in at its value that day and leaves at the account's average. The
// gap between what left and what it was worth that day is the exchange gain or
// loss, worked out here and nowhere else. Pure: the caller stores the result.
// ---------------------------------------------------------------------------

type Decimal = Prisma.Decimal;
const ZERO = new Prisma.Decimal(0);
const cents = (d: Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

export type WorthMove = {
  /** Signed like the movement: + into the account. */
  worthDelta: Decimal;
  /** + a gain, − a loss. */
  gainLoss: Decimal;
};

/**
 * One movement of `amountDelta`, worth `valueDelta` that day (same sign), on an
 * account holding `balance` that cost `worth`.
 *
 * The part that brings the balance toward zero leaves (or, on an overdrawn
 * account, repays) at the average; emptying the account takes exactly what is
 * left. Any part that takes it further from zero is new money, at its own value.
 */
export function moveWorth(args: {
  balance: Decimal;
  worth: Decimal;
  amountDelta: Decimal;
  valueDelta: Decimal;
}): WorthMove {
  const { balance, worth, amountDelta, valueDelta } = args;
  const towardZero = !balance.isZero() && balance.isNegative() !== amountDelta.isNegative();
  if (amountDelta.isZero() || !towardZero) return { worthDelta: valueDelta, gainLoss: ZERO };

  const size = amountDelta.abs();
  const held = balance.abs();
  const closing = Prisma.Decimal.min(size, held);
  // Emptying takes the worth as it stands, so no cent is ever left on a zero balance.
  const fromAverage = closing.equals(held) ? worth.negated() : cents(worth.times(closing).div(held)).negated();
  const beyond = size.equals(closing) ? ZERO : valueDelta.minus(cents(valueDelta.times(closing).div(size)));
  const worthDelta = fromAverage.plus(beyond);
  return { worthDelta, gainLoss: worthDelta.minus(valueDelta) };
}
