import { Prisma } from "@/lib/generated/prisma/client";
import { round6 } from "@/lib/cost-usd";
import { expectedCostMain, loadReceiptInvoiceRates } from "@/lib/reconcile/cost-usd";
import { rateSql } from "./usd";

// ---------------------------------------------------------------------------
// Gives every row written without a main-currency cost the value the replay of
// the stock ledger says a live write would have frozen. The replay is read out of
// lib/reconcile/cost-usd.ts (`expectedCostMain`), the same function the cost check
// compares against, so this file never replays anything itself. Part of the move
// onto the main currency (lib/backfill/main-currency.ts), after `fillMain`.
//
// Only empty columns are filled; a stored value is never overwritten.
// ---------------------------------------------------------------------------

type D = Prisma.Decimal;
type Tx = Prisma.TransactionClient;

export type ColumnReport = { candidates: number; filled: number };

const CHUNK = 5000;

/** What the old cost columns are in: the books' currency before the move. */
const OLD_CURRENCY = `COALESCE((SELECT s."baseCurrency" FROM "AppSettings" s LIMIT 1), 'LYD')`;

/** Sets `column` on the given rows, only where it is still null. Returns the rows changed. */
async function setWhereNull(tx: Tx, table: string, column: string, rows: { id: string; value: D }[]): Promise<number> {
  let changed = 0;
  // Table and column come from the constant list in this file, never from input.
  const sql = `UPDATE "${table}" t SET "${column}" = v."value"
    FROM unnest($1::text[], $2::numeric[]) AS v("id", "value")
    WHERE t."id" = v."id" AND t."${column}" IS NULL`;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK);
    changed += await tx.$executeRawUnsafe(sql, part.map((r) => r.id), part.map((r) => r.value.toString()));
  }
  return changed;
}

/** Receipts that froze no rates take the ones their vendor invoice implies, so each explains its own cost. */
async function fillReceiptRates(tx: Tx): Promise<Record<string, ColumnReport>> {
  const rates: { id: string; value: D }[] = [];
  const landedRates: { id: string; value: D }[] = [];
  for (const r of await loadReceiptInvoiceRates(tx)) {
    if (r.rateToMain == null && r.fromInvoice?.rateToMain != null) rates.push({ id: r.id, value: r.fromInvoice.rateToMain });
    if (r.landedRateMain == null && r.fromInvoice?.landedRateMain != null) {
      landedRates.push({ id: r.id, value: r.fromInvoice.landedRateMain });
    }
  }
  return {
    "Receipt.rateToMain": { candidates: rates.length, filled: await setWhereNull(tx, "Receipt", "rateToMain", rates) },
    "Receipt.landedRateMain": {
      candidates: landedRates.length,
      filled: await setWhereNull(tx, "Receipt", "landedRateMain", landedRates),
    },
  };
}

/** Stock put in by hand with a cost typed in the old dinar column: no document explains it, so it converts here. */
async function fillTypedCosts(tx: Tx): Promise<ColumnReport> {
  const filled = await tx.$executeRawUnsafe(
    `UPDATE "StockMovement" t SET "unitCostMain" = ROUND(t."unitCost" * v.rate, 6)
     FROM (SELECT t."id", ${rateSql(OLD_CURRENCY, `t."createdAt"`)} AS rate FROM "StockMovement" t
           WHERE t."sourceType" = 'MANUAL' AND t."type" IN ('PURCHASE_IN', 'INITIAL')
             AND t."unitCostMain" IS NULL AND t."unitCost" IS NOT NULL) v
     WHERE v."id" = t."id" AND v.rate IS NOT NULL`,
  );
  return { candidates: filled, filled };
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
 * A product the replay cannot cost but that has an old typed cost in dinars gets
 * it at the latest rate, as a hand row written now: the end of history, so no
 * earlier row changes.
 */
async function writeHandRows(tx: Tx, replayedNull: Set<string>): Promise<number> {
  if (replayedNull.size === 0) return 0;
  const products = await tx.$queryRaw<{ id: string; cost: string }[]>`
    SELECT p."id", (p."costPriceBase" * rate."rateToMain")::text AS "cost"
    FROM "Product" p, LATERAL (
      SELECT r."rateToMain" FROM "CurrencyRate" r
      WHERE r."currency" = COALESCE((SELECT s."baseCurrency" FROM "AppSettings" s LIMIT 1), 'LYD') AND r."type" = 'CASH' AND r."effectiveFrom" <= now()
        AND NOT EXISTS (SELECT 1 FROM "CurrencyRate" c WHERE c."correctsId" = r."id")
      ORDER BY r."effectiveFrom" DESC, r."createdAt" DESC LIMIT 1
    ) rate
    WHERE p."costPriceBase" IS NOT NULL AND p."costPriceMain" IS NULL AND p."id" = ANY(${[...replayedNull]}::text[])`;
  const createdAt = new Date();
  const rows = products.map((p) => ({ productId: p.id, costMain: round6(new Prisma.Decimal(p.cost)), source: "BACKFILL" as const, createdAt }));
  if (rows.length === 0) return 0;
  await tx.productCostChange.createMany({ data: rows });
  await setWhereNull(tx, "Product", "costPriceMain", rows.map((r) => ({ id: r.productId, value: r.costMain })));
  return rows.length;
}

/** Every empty main-currency cost column, from the replay. No checks: the caller runs them. */
export async function fillCostMain(tx: Tx) {
  // Before the replay: the average later rows were costed at builds on these.
  const typed = await fillTypedCosts(tx);
  const receiptColumns = await fillReceiptRates(tx);
  const { columns, replayedNull } = await fillFromReplay(tx);
  const backfillHandRows = await writeHandRows(tx, replayedNull);
  if (backfillHandRows > 0) {
    const key = "Product.costPriceMain";
    columns[key] = { candidates: (columns[key]?.candidates ?? 0) + backfillHandRows, filled: (columns[key]?.filled ?? 0) + backfillHandRows };
  }
  const all: Record<string, ColumnReport> = { "StockMovement.typedCost": typed, ...receiptColumns, ...columns };
  return { columns: all, backfillHandRows };
}
