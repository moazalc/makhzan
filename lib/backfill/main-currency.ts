import { Prisma, type PrismaClient } from "@/lib/generated/prisma/client";
import { DEFAULT_MAIN_CURRENCY } from "@/lib/currencies";
import { settleBookWorth, type SettledWorth } from "@/lib/ledger/settle-worth";
import { CHECKS } from "@/lib/reconcile/checks";
import { JOURNAL_CHECKS } from "@/lib/reconcile/journal";
import { runChecks } from "@/lib/reconcile/run";
import type { CheckResult } from "@/lib/reconcile/types";
import { fillCostMain } from "./cost-usd";
import { fillMain } from "./usd";

// ---------------------------------------------------------------------------
// Moving an existing client onto the main currency (main currency design,
// "Moving existing clients", steps 1, 3, 4 and 7).
//
//   1. Rows with no main-currency value, from before the first rate, take that
//      first rate. Every row filled is listed.
//   3. Each account's money gets a starting book worth at the latest rate, and
//      the journal is brought to it with one entry per account.
//   4. Parts still priced in another currency are listed, never converted.
//   7. So are open sales in another currency: each is moved before it is issued.
//
// One transaction, like the other backfills. A dry run is the same run rolled
// back, so the exchange figure the client is shown is the one that gets posted.
// It commits only when every check passes and no balance, stock, debt or figure
// that was already there has changed. Safe to run again.
// ---------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;

export type MoveReport = {
  applied: boolean;
  /** False: the books are off, so exchange gains and losses are not being recorded. */
  booksOn: boolean;
  /** Per table, the ids of the rows given a value. */
  filled: { table: string; ids: string[] }[];
  /** Rows still without a value: their currency never had a rate. */
  stillEmpty: { table: string; rows: number }[];
  costs: { column: string; filled: number }[];
  worth: SettledWorth[];
  /** Σ of what `worth` posts to exchange gain/loss. */
  exchangeDifference: Prisma.Decimal;
  toReprice: { ref: string; label: string; price: string; currency: string }[];
  openSales: { kind: "ORDER" | "INVOICE"; ref: string; currency: string }[];
  /** Figures that must not move and did. Empty, or nothing is saved. */
  changed: string[];
  checks: CheckResult[];
};

class Rollback extends Error {
  constructor(public readonly report: MoveReport) {
    super("rollback");
  }
}

/** Everything the move must leave exactly as it was, one text per figure. */
async function figures(tx: Tx): Promise<Map<string, string>> {
  const rows = await tx.$queryRaw<{ what: string; value: string }[]>`
    SELECT 'account ' || "ref" AS "what", "balance"::text AS "value" FROM "BankAccount"
    UNION ALL SELECT 'stock ' || "productId" || ' ' || "warehouseId", "quantity"::text FROM "StockLevel"
    UNION ALL SELECT 'debt ' || "counterpartyId" || ' ' || "currency" || ' ' || "direction", "balance"::text FROM "CreditBalance"
    UNION ALL SELECT 'invoice ' || "id", "totalMain"::text FROM "Invoice" WHERE "totalMain" IS NOT NULL
    UNION ALL SELECT 'cost of ' || "id", "unitCostMain"::text FROM "StockMovement" WHERE "unitCostMain" IS NOT NULL
    UNION ALL SELECT 'part cost ' || "id", "costPriceMain"::text FROM "Product" WHERE "costPriceMain" IS NOT NULL`;
  return new Map(rows.map((r) => [r.what, r.value]));
}

export async function moveToMainCurrency(
  db: PrismaClient,
  opts: { apply: boolean; userId?: string | null },
): Promise<MoveReport> {
  try {
    return await db.$transaction(
      async (tx) => {
        const before = await figures(tx);
        const settings = await tx.appSettings.findUnique({ where: { id: "app" }, select: { journalMode: true, mainCurrency: true } });
        const journal = !!settings && settings.journalMode !== "OFF";

        const { tables } = await fillMain(tx);
        const costs = await fillCostMain(tx);
        const worth = await settleBookWorth(tx, { journal, userId: opts.userId });

        const other = { not: settings?.mainCurrency ?? DEFAULT_MAIN_CURRENCY };
        const products = await tx.product.findMany({
          where: { currency: other, status: "ACTIVE" },
          orderBy: { ref: "asc" },
          select: { ref: true, label: true, sellPrice: true, currency: true },
        });
        const orders = await tx.order.findMany({
          where: { direction: "SALE", currency: other, status: { in: ["DRAFT", "CONFIRMED"] }, invoice: { is: null } },
          orderBy: { ref: "asc" },
          select: { ref: true, currency: true },
        });
        const invoices = await tx.invoice.findMany({
          where: { direction: "SALE", currency: other, status: "DRAFT" },
          orderBy: { ref: "asc" },
          select: { ref: true, currency: true },
        });

        const after = await figures(tx);
        const changed = [...before].filter(([what, value]) => after.get(what) !== value).map(([what]) => what);
        const checks = await runChecks(tx, journal ? [...CHECKS, ...JOURNAL_CHECKS] : CHECKS);

        const report: MoveReport = {
          booksOn: journal,
          applied: opts.apply && changed.length === 0 && checks.every((c) => c.ok),
          filled: tables.filter((t) => t.ids.length > 0).map((t) => ({ table: t.table, ids: t.ids })),
          stillEmpty: tables.filter((t) => t.noRate > 0).map((t) => ({ table: t.table, rows: t.noRate })),
          costs: Object.entries(costs.columns)
            .filter(([, c]) => c.filled > 0)
            .map(([column, c]) => ({ column, filled: c.filled })),
          worth,
          exchangeDifference: worth.reduce((s, w) => s.plus(w.difference ?? 0), new Prisma.Decimal(0)),
          toReprice: products.map((p) => ({
            ref: p.ref,
            label: p.label,
            price: p.sellPrice?.toString() ?? "",
            currency: p.currency,
          })),
          openSales: [
            ...orders.map((o) => ({ kind: "ORDER" as const, ref: o.ref, currency: o.currency })),
            ...invoices.map((i) => ({ kind: "INVOICE" as const, ref: i.ref, currency: i.currency })),
          ],
          changed,
          checks,
        };
        if (!report.applied) throw new Rollback(report);
        return report;
      },
      { timeout: 30 * 60_000, maxWait: 60_000 },
    );
  } catch (error) {
    if (error instanceof Rollback) return error.report;
    throw error;
  }
}
