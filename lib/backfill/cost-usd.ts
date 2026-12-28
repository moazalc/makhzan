import { Prisma, type PrismaClient } from "@/lib/generated/prisma/client";
import { handCostMain } from "@/lib/cost-usd";
import { COST_CHECKS, stockLevel, USD_CHECKS } from "@/lib/reconcile/checks";
import { expectedCostMain, loadReceiptInvoiceRates } from "@/lib/reconcile/cost-usd";
import { runChecks } from "@/lib/reconcile/run";
import type { CheckResult } from "@/lib/reconcile/types";

// ---------------------------------------------------------------------------
// The USD cost backfill (books Phase 1b).
//
// Rows written before USD costs existed get the value the replay of the stock
// ledger says the live writes would have frozen. The replay is read out of
// lib/reconcile/cost-usd.ts (`expectedCostMain`), the same function the usd-cost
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
  costPriceMain: string;
  cashRate: string;
  asLyd: string;
  diffPct: string;
};

export type ReceiptRatesSkipped = { id: string; ref: string; receiptRate: string; invoiceRate: string };

export type CostBackfillReport = {
  /** Receipts whose own exchangeRate is not their invoice's: rates left unset, costed from the invoice. */
  receiptRatesSkipped: ReceiptRatesSkipped[];
  applied: boolean;
  /** A 1a USD check or stock-level failed going in: nothing was written. */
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
 * vendor invoice implies, so it explains its own USD cost from now on. Only
 * when the receipt's own exchangeRate is the invoice's: receipts older than
 * that column store its default (1), and the usd rate only makes sense with
 * the right exchange rate. Those stay null and are listed; the check's invoice
 * fallback already has the correct factor. Receipt.exchangeRate is never
 * rewritten.
 */
async function fillReceiptRates(
  tx: Tx,
): Promise<{ columns: Record<string, ColumnReport>; skipped: ReceiptRatesSkipped[] }> {
  const usdRates: { id: string; value: D }[] = [];
  const landedRates: { id: string; value: D }[] = [];
  const skipped: ReceiptRatesSkipped[] = [];
  for (const r of await loadReceiptInvoiceRates(tx)) {
    if (r.usdRate != null && r.landedRateMain != null) continue;
    const rates = r.fromInvoice;
    if (rates == null) continue;
    if (!r.receiptExchangeRate.equals(rates.exchangeRate)) {
      skipped.push({
        id: r.id,
        ref: r.ref,
        receiptRate: r.receiptExchangeRate.toFixed(6),
        invoiceRate: rates.exchangeRate.toFixed(6),
      });
      continue;
    }
    if (r.usdRate == null && rates.usdRate != null) usdRates.push({ id: r.id, value: rates.usdRate });
    if (r.landedRateMain == null && rates.landedRateMain != null) landedRates.push({ id: r.id, value: rates.landedRateMain });
  }
  return {
    columns: {
      "Receipt.usdRate": { candidates: usdRates.length, filled: await setWhereNull(tx, "Receipt", "usdRate", usdRates) },
      "Receipt.landedRateMain": {
        candidates: landedRates.length,
        filled: await setWhereNull(tx, "Receipt", "landedRateMain", landedRates),
      },
    },
    skipped,
  };
}

/** Fills every null cost column the replay knows. */
async function fillFromReplay(tx: Tx): Promise<{ columns: Record<string, ColumnReport>; replayedNull: Set<string> }> {
  const byColumn = new Map<string, { table: string; column: string; rows: { id: string; value: D }[] }>();
  const replayedNull = new Set<string>(); // products whose replayed costPriceMain is unknown
  for (const e of await expectedCostMain(tx)) {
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
    WHERE "costPriceBase" IS NOT NULL AND "costPriceMain" IS NULL AND "id" = ANY(${[...replayedNull]}::text[])`;
  const createdAt = new Date();
  const rows = products.flatMap((p) => {
    const costBase = new Prisma.Decimal(p.costPriceBase);
    const costMain = handCostMain(costBase, rate);
    return costMain == null ? [] : [{ productId: p.id, costBase, usdRate: rate, costMain, source: "BACKFILL" as const, createdAt }];
  });
  if (rows.length === 0) return 0;
  await tx.productCostChange.createMany({ data: rows });
  await setWhereNull(tx, "Product", "costPriceMain", rows.map((r) => ({ id: r.productId, value: r.costMain })));
  return rows.length;
}

/** Products whose typed and replayed costs differ by more than 10% at today's rate. */
async function reviewList(tx: Tx, rate: D | null): Promise<ReviewRow[]> {
  if (rate == null) return [];
  const products = await tx.$queryRaw<{ id: string; label: string; costPriceBase: string; costPriceMain: string }[]>`
    SELECT "id", "label", "costPriceBase"::text AS "costPriceBase", "costPriceMain"::text AS "costPriceMain"
    FROM "Product" WHERE "costPriceBase" > 0 AND "costPriceMain" IS NOT NULL ORDER BY "label", "id"`;
  const out: ReviewRow[] = [];
  for (const p of products) {
    const base = new Prisma.Decimal(p.costPriceBase);
    const usd = new Prisma.Decimal(p.costPriceMain);
    const asLyd = usd.times(rate);
    const diffPct = asLyd.minus(base).abs().dividedBy(base).times(100);
    if (diffPct.lessThanOrEqualTo(REVIEW_THRESHOLD_PCT)) continue;
    out.push({
      productId: p.id,
      label: p.label,
      costPriceBase: base.toFixed(2),
      costPriceMain: usd.toFixed(6),
      cashRate: rate.toFixed(6),
      asLyd: asLyd.toFixed(2),
      diffPct: diffPct.toFixed(2),
    });
  }
  return out;
}

/** Every unset USD cost column, from the replay. No checks: the caller runs them. */
export async function fillCostMain(tx: Tx) {
  const { columns: receiptColumns, skipped: receiptRatesSkipped } = await fillReceiptRates(tx);
  const { columns, replayedNull } = await fillFromReplay(tx);
  const rate = await todaysCashRate(tx);
  const backfillHandRows = await writeHandRows(tx, replayedNull, rate);
  if (backfillHandRows > 0) {
    const key = "Product.costPriceMain";
    columns[key] = { candidates: (columns[key]?.candidates ?? 0) + backfillHandRows, filled: (columns[key]?.filled ?? 0) + backfillHandRows };
  }
  return { columns: { ...receiptColumns, ...columns }, receiptRatesSkipped, backfillHandRows, rate };
}

/**
 * Fill every unset USD cost column from the replay, then run the usd-cost check
 * on the result inside the same transaction. Commits only when `apply` is set
 * AND the 1a and stock-level checks passed going in AND every check passes coming out.
 */
export async function backfillCostMain(db: PrismaClient, opts: { apply: boolean }): Promise<CostBackfillReport> {
  try {
    return await db.$transaction(
      async (tx) => {
        // stock-level too: the replay's on-hand is the movement sum, the live write reads StockLevel.
        const gate = await runChecks(tx, [...USD_CHECKS, stockLevel]);
        if (!gate.every((c) => c.ok)) {
          throw new Rollback({ applied: false, refused: true, receiptRatesSkipped: [], columns: {}, backfillHandRows: 0, checks: gate, review: [] });
        }

        const { columns, receiptRatesSkipped, backfillHandRows, rate } = await fillCostMain(tx);

        const checks = [...gate, ...(await runChecks(tx, COST_CHECKS))];
        const review = await reviewList(tx, rate);
        const report: CostBackfillReport = {
          applied: opts.apply && checks.every((c) => c.ok),
          refused: false,
          receiptRatesSkipped,
          columns,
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
