import { Prisma } from "@/lib/generated/prisma/client";
import type { Currency } from "@/lib/generated/prisma/enums";

// ---------------------------------------------------------------------------
// The USD measurement rule.
//
// The books keep their base currency (LYD): every `*Base` column stays the
// answer to "what was this worth in dinars that day". Beside it, every money
// row also freezes what it was worth in dollars, by ONE rule:
//
//   usd = round(base ÷ usdRate, 2)
//
// where `usdRate` is the row's own `exchangeRate` when the row is in USD (so a
// USD row measures back to its own amount, to the cent, for any rate above 1)
// and the table USD rate at the row's moment otherwise.
//
// Pure on purpose — no `server-only`, no client — so the backfill script can
// replay exactly what the forward writes froze. `lib/fx.ts` adds the lookup.
// ---------------------------------------------------------------------------

/** The currency every document also measures itself in (see `usdRate`). */
export const MEASURE_CURRENCY: Currency = "USD";

/**
 * The moment a document dated `date` reads its rate at. A rate takes effect
 * from a moment and a day can hold several, but document dates are days (UTC
 * midnight from the picker). So: a document dated today or later reads NOW — the
 * rate the person is looking at — and a backdated one reads the END of its day,
 * the last rate that day ended on.
 */
export function rateMoment(date: Date, now: Date = new Date()): Date {
  const endOfDay = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1) -
      1,
  );
  return endOfDay.getTime() < now.getTime() ? endOfDay : now;
}

/** The USD value of a base amount, or null when no USD rate was in force. */
export function toUsd(
  amountBase: Prisma.Decimal,
  usdRate: Prisma.Decimal | null,
): Prisma.Decimal | null {
  if (usdRate === null) return null;
  return amountBase.div(usdRate).toDecimalPlaces(2);
}

/** A sum of USD values; unknown (null) if either side is. */
export function plusUsd(
  a: Prisma.Decimal | null,
  b: Prisma.Decimal | null,
): Prisma.Decimal | null {
  if (a === null || b === null) return null;
  return a.plus(b);
}

/** The rate a row measures at: its own for a USD row, else the table's. */
export function measureRate(
  currency: Currency,
  exchangeRate: Prisma.Decimal,
  tableUsdRate: Prisma.Decimal | null,
): Prisma.Decimal | null {
  return currency === MEASURE_CURRENCY ? exchangeRate : tableUsdRate;
}

export type UsdRateRow = {
  effectiveFrom: Date;
  createdAt: Date;
  rateToBase: Prisma.Decimal;
};

/**
 * The USD rate in force at `moment` among `rows` — the latest `effectiveFrom` at
 * or before it, a tie going to the later `createdAt` — the same order
 * `rateRowOn` reads. Callers pass rows with corrected ones already removed.
 */
export function usdRateAt(
  rows: UsdRateRow[],
  moment: Date,
): Prisma.Decimal | null {
  let best: UsdRateRow | null = null;
  for (const row of rows) {
    if (row.effectiveFrom.getTime() > moment.getTime()) continue;
    if (
      !best ||
      row.effectiveFrom.getTime() > best.effectiveFrom.getTime() ||
      (row.effectiveFrom.getTime() === best.effectiveFrom.getTime() &&
        row.createdAt.getTime() > best.createdAt.getTime())
    ) {
      best = row;
    }
  }
  return best ? best.rateToBase : null;
}

/** A document line as the counter bank rate difference reads it. */
export type BankPricedLine = {
  lineSubtotal: Prisma.Decimal;
  lineTax: Prisma.Decimal;
  bankPriced: boolean;
};

/**
 * A counter sale's bank rate difference (Phase 1c, Decision 7 as refined by
 * the final review): the part of its USD value that came from pricing at the
 * bank rate rather than the cash rate — over the lines priced FROM A USD LIST
 * PRICE AT THE BANK RATE only (`bankPriced`). An LYD-listed part or a
 * hand-typed price costs the same dinars by cash or transfer, so it carries
 * none.
 *
 *   bankBase = round(Σ lineSubtotal × rate, 2) + round(Σ lineTax × rate, 2)
 *   gap      = round(bankBase ÷ usdRate, 2) − round(bankBase ÷ priceRate, 2)
 *
 * over the bank-priced lines — the same rounding `baseTotals` gives a whole
 * document, so an all-bank-priced sale's gap is `totalUsd − round(totalBase ÷
 * priceRate, 2)` to the cent. Built from LINES rather than the invoice's
 * totals, so a credit note (whose lines inherit the flag), a cash-rate
 * correction and the reconcile check all land on the same figure from stored
 * columns. A late discount is not in it: a counter sale is paid in full the
 * moment it exists, so it never gets one.
 *
 * Null when no line is bank-priced, the document has no price rate, or it is
 * not measured (no USD rate on file).
 */
export function counterBankRateDiffUsd(args: {
  lines: BankPricedLine[];
  /** The document's own rate into base. */
  exchangeRate: Prisma.Decimal;
  /** The document's (cash) USD rate — what it is measured at. */
  usdRate: Prisma.Decimal | null;
  /** The rate its prices were converted at (`Invoice.priceRate`). */
  priceRate: Prisma.Decimal | null;
}): Prisma.Decimal | null {
  const { usdRate, priceRate } = args;
  if (usdRate === null || priceRate === null) return null;
  const bank = args.lines.filter((l) => l.bankPriced);
  if (bank.length === 0) return null;
  const zero = new Prisma.Decimal(0);
  const subtotal = bank.reduce((s, l) => s.plus(l.lineSubtotal), zero);
  const tax = bank.reduce((s, l) => s.plus(l.lineTax), zero);
  const bankBase = subtotal
    .times(args.exchangeRate)
    .toDecimalPlaces(2)
    .plus(tax.times(args.exchangeRate).toDecimalPlaces(2));
  return toUsd(bankBase, usdRate)!.minus(toUsd(bankBase, priceRate)!);
}
