import { Prisma, type PrismaClient } from "@/lib/generated/prisma/client";
import { handCostUsd } from "@/lib/cost-usd";
import { COST_CHECKS, USD_CHECKS } from "@/lib/reconcile/checks";
import { expectedCostUsd, receiptRatesFromInvoice } from "@/lib/reconcile/cost-usd";
import { runChecks } from "@/lib/reconcile/run";
import type { CheckResult } from "@/lib/reconcile/types";

// ---------------------------------------------------------------------------
// The USD cost backfill (books Phase 1b).
//
// Rows written before USD costs existed get the value the replay of the stock
// ledger says the live writes would have frozen. The replay is read out of
// lib/reconcile/cost-usd.ts (`expectedCostUsd`), the same function the usd-cost
// check compares against, so this file never replays anything itself.
//
// Safety, as in the 1a backfill:
//   - Only null columns are filled; a stored value is never overwritten.
//   - ONE transaction. The 1a USD checks run first (a failure refuses the run),
//     the usd-cost check runs on the uncommitted result, and a dry run is the
//     same run rolled back.
// ---------------------------------------------------------------------------

type D = Prisma.Decimal;
type Tx = Prisma.TransactionClient;

export type ColumnReport = { candidates: number; filled: number };

export type ReviewRow = {
  productId: string;
  label: string;
  costPriceBase: string;
  costPriceUsd: string;
  cashRate: string;
  asLyd: string;
  diffPct: string;
};

export type CostBackfillReport = {
  applied: boolean;
  /** The 1a USD checks failed going in: nothing was written. */
  refused: boolean;
  /** Per "Table.column". */
  columns: Record<string, ColumnReport>;
  backfillHandRows: number;
  checks: CheckResult[];
  /** Products whose typed and replayed costs are more than 10% apart. Information only. */
  review: ReviewRow[];
};

class Rollback extends Error {
  constructor(public readonly report: CostBackfillReport) {
    super("rollback");
  }
}

const dec = (s: string | null): D | null => (s == null ? null : new Prisma.Decimal(s));
const CHUNK = 5000;
const REVIEW_THRESHOLD_PCT = new Prisma.Decimal(10);

/** Today's cash rate: the latest uncorrected USD CASH row (raw read — no lib/fx). */
async function todaysCashRate(tx: Tx): Promise<D | null> {
  const rows = await tx.$queryRaw<{ rate: string }[]>`
    SELECT r."rateToBase"::text AS "rate" FROM "ExchangeRate" r
    WHERE r."currency" = 'USD' AND r."type" = 'CASH' AND r."effectiveFrom" <= now()
      AND NOT EXISTS (SELECT 1 FROM "ExchangeRate" c WHERE c."correctsId" = r."id")
    ORDER BY r."effectiveFrom" DESC, r."createdAt" DESC LIMIT 1`;
  return rows[0] ? new Prisma.Decimal(rows[0].rate) : null;
}

/** Sets `column` on the given rows, only where it is still null. Returns the rows changed. */
async function setWhereNull(tx: Tx, table: string, column: string, rows: { id: string; value: D }[]): Promise<number> {
  let changed = 0;
  // Table and column come from the constant list in this file, never from input.
  const sql = `UPDATE "${table}" t SET "${column}" = v."value"
    FROM unnest($1::text[], $2::numeric[]) AS v("id", "value")
    WHERE t."id" = v."id" AND t."${column}" IS NULL`;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK);
    changed += await tx.$executeRawUnsafe(sql, part.map((r) => r.id), part.map((r) => r.value.toFixed(6)));
  }
  return changed;
}

/**
 * Receipts from before 1b have no frozen USD rates: give each the values its
 * vendor invoice implies (the same fallback the check uses), so it explains its
 * own USD cost from now on.
 */
async function fillReceiptRates(tx: Tx): Promise<Record<string, ColumnReport>> {
  const receipts = await tx.$queryRaw<
    {
      id: string;
      usdRate: string | null;
      landedRateUsd: string | null;
      invoiceId: string | null;
      exchangeRate: string | null;
      invoiceUsdRate: string | null;
      subtotalUsd: string | null;
    }[]
  >`
    SELECT r."id", r."usdRate"::text AS "usdRate", r."landedRateUsd"::text AS "landedRateUsd",
           i."id" AS "invoiceId", i."exchangeRate"::text AS "exchangeRate",
           i."usdRate"::text AS "invoiceUsdRate", i."subtotalUsd"::text AS "subtotalUsd"
    FROM "Receipt" r LEFT JOIN "Invoice" i ON i."orderId" = r."orderId"
    WHERE r."usdRate" IS NULL OR r."landedRateUsd" IS NULL`;
  const landed = await tx.$queryRaw<{ invoiceId: string; amountUsd: string | null }[]>`
    SELECT lc."invoiceId", l."amountUsd"::text AS "amountUsd"
    FROM "LandedCostLine" l JOIN "LandedCost" lc ON lc."id" = l."landedCostId"`;
  const landedOf = new Map<string, (D | null)[]>();
  for (const l of landed) landedOf.set(l.invoiceId, [...(landedOf.get(l.invoiceId) ?? []), dec(l.amountUsd)]);

  const usdRates: { id: string; value: D }[] = [];
  const landedRates: { id: string; value: D }[] = [];
  let usdCandidates = 0;
  let landedCandidates = 0;
  for (const r of receipts) {
    const rates =
      r.invoiceId == null
        ? null
        : receiptRatesFromInvoice(
            {
              exchangeRate: new Prisma.Decimal(r.exchangeRate ?? 0),
              usdRate: dec(r.invoiceUsdRate),
              subtotalUsd: dec(r.subtotalUsd),
            },
            landedOf.get(r.invoiceId) ?? [],
          );
    if (r.usdRate == null && rates?.usdRate != null) {
      usdCandidates++;
      usdRates.push({ id: r.id, value: rates.usdRate });
    }
    if (r.landedRateUsd == null && rates?.landedRateUsd != null) {
      landedCandidates++;
      landedRates.push({ id: r.id, value: rates.landedRateUsd });
    }
  }
  return {
    "Receipt.usdRate": { candidates: usdCandidates, filled: await setWhereNull(tx, "Receipt", "usdRate", usdRates) },
    "Receipt.landedRateUsd": {
      candidates: landedCandidates,
      filled: await setWhereNull(tx, "Receipt", "landedRateUsd", landedRates),
    },
  };
}

/** Fills every null cost column the replay knows. */
async function fillFromReplay(tx: Tx): Promise<{ columns: Record<string, ColumnReport>; replayedNull: Set<string> }> {
  const byColumn = new Map<string, { table: string; column: string; rows: { id: string; value: D }[] }>();
  const replayedNull = new Set<string>(); // products whose replayed costPriceUsd is unknown
  for (const e of await expectedCostUsd(tx)) {
    if (e.table === "Product" && e.expected == null) replayedNull.add(e.id);
    if (e.stored != null || e.expected == null) continue;
    const key = `${e.table}.${e.column}`;
    const entry = byColumn.get(key) ?? { table: e.table, column: e.column, rows: [] };
    entry.rows.push({ id: e.id, value: e.expected });
    byColumn.set(key, entry);
  }
  const columns: Record<string, ColumnReport> = {};
  for (const [key, { table, column, rows }] of byColumn) {
    columns[key] = { candidates: rows.length, filled: await setWhereNull(tx, table, column, rows) };
  }
  return { columns, replayedNull };
}

/**
 * Plan Decision 4: a product the replay cannot cost but that has a typed cost
 * gets a BACKFILL hand row at today's cash rate, written now — the end of
 * history, so no earlier row changes.
 */
async function writeHandRows(tx: Tx, replayedNull: Set<string>, rate: D | null): Promise<number> {
  if (rate == null || replayedNull.size === 0) return 0;
  const products = await tx.$queryRaw<{ id: string; costPriceBase: string }[]>`
    SELECT "id", "costPriceBase"::text AS "costPriceBase" FROM "Product"
    WHERE "costPriceBase" IS NOT NULL AND "costPriceUsd" IS NULL AND "id" = ANY(${[...replayedNull]}::text[])`;
  const createdAt = new Date();
  const rows = products.flatMap((p) => {
    const costBase = new Prisma.Decimal(p.costPriceBase);
    const costUsd = handCostUsd(costBase, rate);
    return costUsd == null ? [] : [{ productId: p.id, costBase, usdRate: rate, costUsd, source: "BACKFILL" as const, createdAt }];
  });
  if (rows.length === 0) return 0;
  await tx.productCostChange.createMany({ data: rows });
  await setWhereNull(tx, "Product", "costPriceUsd", rows.map((r) => ({ id: r.productId, value: r.costUsd })));
  return rows.length;
}

/** Products whose typed and replayed costs differ by more than 10% at today's rate. */
async function reviewList(tx: Tx, rate: D | null): Promise<ReviewRow[]> {
  if (rate == null) return [];
  const products = await tx.$queryRaw<{ id: string; label: string; costPriceBase: string; costPriceUsd: string }[]>`
    SELECT "id", "label", "costPriceBase"::text AS "costPriceBase", "costPriceUsd"::text AS "costPriceUsd"
    FROM "Product" WHERE "costPriceBase" > 0 AND "costPriceUsd" IS NOT NULL ORDER BY "label", "id"`;
  const out: ReviewRow[] = [];
  for (const p of products) {
    const base = new Prisma.Decimal(p.costPriceBase);
    const usd = new Prisma.Decimal(p.costPriceUsd);
    const asLyd = usd.times(rate);
    const diffPct = asLyd.minus(base).abs().dividedBy(base).times(100).toDecimalPlaces(2);
    if (diffPct.lessThanOrEqualTo(REVIEW_THRESHOLD_PCT)) continue;
    out.push({
      productId: p.id,
      label: p.label,
      costPriceBase: base.toFixed(2),
      costPriceUsd: usd.toFixed(6),
      cashRate: rate.toFixed(6),
      asLyd: asLyd.toFixed(2),
      diffPct: diffPct.toFixed(2),
    });
  }
  return out;
}

/**
 * Fill every unset USD cost column from the replay, then run the usd-cost check
 * on the result inside the same transaction. Commits only when `apply` is set
 * AND the 1a checks passed going in AND every check passes coming out.
 */
export async function backfillCostUsd(db: PrismaClient, opts: { apply: boolean }): Promise<CostBackfillReport> {
  try {
    return await db.$transaction(
      async (tx) => {
        const gate = await runChecks(tx, USD_CHECKS);
        if (!gate.every((c) => c.ok)) {
          throw new Rollback({ applied: false, refused: true, columns: {}, backfillHandRows: 0, checks: gate, review: [] });
        }

        const receiptColumns = await fillReceiptRates(tx);
        const { columns, replayedNull } = await fillFromReplay(tx);
        const rate = await todaysCashRate(tx);
        const backfillHandRows = await writeHandRows(tx, replayedNull, rate);
        if (backfillHandRows > 0) {
          const key = "Product.costPriceUsd";
          columns[key] = { candidates: (columns[key]?.candidates ?? 0) + backfillHandRows, filled: (columns[key]?.filled ?? 0) + backfillHandRows };
        }

        const checks = [...gate, ...(await runChecks(tx, COST_CHECKS))];
        const review = await reviewList(tx, rate);
        const report: CostBackfillReport = {
          applied: opts.apply && checks.every((c) => c.ok),
          refused: false,
          columns: { ...receiptColumns, ...columns },
          backfillHandRows,
          checks,
          review,
        };
        if (!report.applied) throw new Rollback(report);
        return report;
      },
      { timeout: 600_000, maxWait: 30_000 },
    );
  } catch (error) {
    if (error instanceof Rollback) return error.report;
    throw error;
  }
}
