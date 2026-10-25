import { Prisma, type CreditDirection, type Currency } from "@/lib/generated/prisma/client";

/**
 * A party's positions netted per currency — the COMBINED statement layout's
 * view of "where do we stand". What they owe us minus what we owe them, stated
 * on the side it falls as a positive balance. A currency that nets to zero is
 * dropped: nothing is outstanding in it.
 *
 * Display only. The ledger keeps both buckets; offsetting them for real is a
 * مقاصة (PartySettlement).
 */
export function netByCurrency<C extends Currency | string>(
  rows: { currency: C; direction: CreditDirection; balance: Prisma.Decimal }[],
): { currency: C; direction: CreditDirection; balance: Prisma.Decimal }[] {
  const net = new Map<C, Prisma.Decimal>();
  for (const row of rows) {
    const effect = row.direction === "RECEIVABLE" ? row.balance : row.balance.negated();
    net.set(row.currency, (net.get(row.currency) ?? new Prisma.Decimal(0)).plus(effect));
  }
  return [...net]
    .filter(([, balance]) => !balance.isZero())
    .map(([currency, balance]) => ({
      currency,
      direction: balance.lessThan(0) ? ("PAYABLE" as const) : ("RECEIVABLE" as const),
      balance: balance.abs(),
    }));
}
