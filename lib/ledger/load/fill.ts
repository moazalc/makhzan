import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import type { Fill, LoadCtx } from "../source";

// Filling in old rows that have no dollar value (books 2d, Decision 1). The
// stored row is never written: the filled figure only feeds the rule.

type Tx = Prisma.TransactionClient;

/** The first USD cash rate ever entered: earliest effectiveFrom among rows no correction replaced. */
export async function firstUsdRate(tx: Tx): Promise<Prisma.Decimal | null> {
  const row = await tx.exchangeRate.findFirst({
    where: { currency: "USD", type: "CASH", correctedBy: { is: null } },
    orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }],
    select: { rateToBase: true },
  });
  return row?.rateToBase ?? null;
}

/** A load context whose first rate is read once. */
export function loadCtx(tx: Tx, extra: Partial<LoadCtx> = {}): LoadCtx {
  let first: Promise<Prisma.Decimal | null> | null = null;
  return {
    firstUsdRate: () => (first ??= firstUsdRate(tx)),
    ...extra,
  };
}

/** USD of a base amount, as lib/measure.ts `toMain` rounds it. */
function toMain(base: Prisma.Decimal, usdRate: Prisma.Decimal): Prisma.Decimal {
  return base.div(usdRate).toDecimalPlaces(2);
}

/**
 * A row's USD rate and USD figure. Stored values win. A non-USD row with no
 * USD rate takes the first rate ever entered; a USD row takes its own rate.
 * A missing USD figure is recomputed from the base amount. Each fill is
 * recorded in `fills`.
 */
export async function measured(
  row: { currency: Currency; exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null; base?: Prisma.Decimal; usd?: Prisma.Decimal | null },
  ctx: LoadCtx,
  fills: Fill[],
  kind: string,
  id: string,
): Promise<{ usdRate: Prisma.Decimal | null; usd: Prisma.Decimal | null }> {
  let usdRate = row.usdRate;
  if (usdRate === null) {
    usdRate = row.currency === "USD" ? row.exchangeRate : await ctx.firstUsdRate();
    if (usdRate !== null) fills.push({ kind, id, what: `usdRate ${usdRate.toString()} (first rate)` });
  }
  let usd = row.usd ?? null;
  if (usd === null && row.base !== undefined && usdRate !== null) {
    usd = toMain(row.base, usdRate);
    fills.push({ kind, id, what: `usd ${usd.toFixed(2)} from base` });
  }
  return { usdRate, usd };
}

/** Rows strictly before (createdAt, id). */
export function before(row: { createdAt: Date; id: string }) {
  return {
    OR: [{ createdAt: { lt: row.createdAt } }, { createdAt: row.createdAt, id: { lt: row.id } }],
  };
}
