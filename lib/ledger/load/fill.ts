import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { getMainCurrency } from "@/lib/fx";
import { mainValue } from "@/lib/measure";
import type { Fill, LoadCtx } from "../source";

// Filling in old rows that have no main-currency value (books 2d, Decision 1). The
// stored row is never written: the filled figure only feeds the rule.

type Tx = Prisma.TransactionClient;

/** A currency's first rate ever entered: earliest effectiveFrom among rows no correction replaced. */
export async function firstRate(tx: Tx, currency: Currency): Promise<Prisma.Decimal | null> {
  if (currency === (await getMainCurrency())) return new Prisma.Decimal(1);
  const row = await tx.currencyRate.findFirst({
    where: { currency, type: "CASH", correctedBy: { is: null } },
    orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }],
    select: { rateToMain: true },
  });
  return row?.rateToMain ?? null;
}

/** A load context whose first rates are read once. */
export function loadCtx(tx: Tx, extra: Partial<LoadCtx> = {}): LoadCtx {
  const first = new Map<Currency, Promise<Prisma.Decimal | null>>();
  return {
    firstRate: (currency) => {
      const known = first.get(currency) ?? firstRate(tx, currency);
      first.set(currency, known);
      return known;
    },
    ...extra,
  };
}

/**
 * A row's rate and main-currency figure. Stored values win. A row with no rate
 * takes its currency's first rate ever entered (1 for the main currency). A
 * missing figure is recomputed from the row's own amount. Each fill is recorded
 * in `fills`.
 */
export async function measured(
  row: { currency: Currency; rateToMain: Prisma.Decimal | null; amount?: Prisma.Decimal; usd?: Prisma.Decimal | null },
  ctx: LoadCtx,
  fills: Fill[],
  kind: string,
  id: string,
): Promise<{ rateToMain: Prisma.Decimal | null; usd: Prisma.Decimal | null }> {
  let rateToMain = row.rateToMain;
  if (rateToMain === null) {
    rateToMain = await ctx.firstRate(row.currency);
    if (rateToMain !== null) fills.push({ kind, id, what: `rateToMain ${rateToMain.toString()} (first rate)` });
  }
  let usd = row.usd ?? null;
  if (row.usd === null && row.amount !== undefined && rateToMain !== null) {
    usd = mainValue(row.amount, rateToMain);
    fills.push({ kind, id, what: `main ${usd.toFixed(2)} from the amount` });
  }
  return { rateToMain, usd };
}

/** Rows strictly before (createdAt, id). */
export function before(row: { createdAt: Date; id: string }) {
  return {
    OR: [{ createdAt: { lt: row.createdAt } }, { createdAt: row.createdAt, id: { lt: row.id } }],
  };
}
