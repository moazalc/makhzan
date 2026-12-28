import { Prisma } from "@/lib/generated/prisma/client";

// ---------------------------------------------------------------------------
// What an amount in another currency is worth in the main one. Pure: the rate
// is always given, "1 main = N of the currency", never looked up here.
// ---------------------------------------------------------------------------

type Num = Prisma.Decimal | string | number;

/** `amount` in the main currency, to the cent; null with no usable rate. */
export function worthInMain(amount: Num, perMain: Num | null | undefined): Prisma.Decimal | null {
  if (perMain == null || perMain === "") return null;
  const rate = new Prisma.Decimal(perMain);
  return rate.greaterThan(0) ? new Prisma.Decimal(amount).dividedBy(rate).toDecimalPlaces(2) : null;
}

/** The same at the rates a document froze, so it never moves afterwards. */
export function worthAtDocument(
  amount: Num,
  doc: { exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null },
): Prisma.Decimal | null {
  if (!doc.usdRate || doc.usdRate.lessThanOrEqualTo(0)) return null;
  return new Prisma.Decimal(amount).times(doc.exchangeRate).dividedBy(doc.usdRate).toDecimalPlaces(2);
}

/**
 * Per-currency balances as one main-currency total at the given rates. Null as
 * soon as one non-zero balance has no rate: a total that leaves money out is a
 * wrong number.
 */
export function totalInMain(
  lines: { currency: string; total: Num }[],
  perMain: Record<string, string | null>,
): Prisma.Decimal | null {
  let sum = new Prisma.Decimal(0);
  for (const l of lines) {
    const worth = new Prisma.Decimal(l.total).isZero() ? sum.times(0) : worthInMain(l.total, perMain[l.currency]);
    if (!worth) return null;
    sum = sum.plus(worth);
  }
  return sum;
}
