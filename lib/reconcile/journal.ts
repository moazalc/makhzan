import { Prisma, type PrismaClient } from "@/lib/generated/prisma/client";
import { loaderFor } from "@/lib/ledger/load";
import { loadCtx } from "@/lib/ledger/load/fill";
import { invoiceMain } from "@/lib/ledger/load/selling";
import { listSources } from "@/lib/ledger/replay";
import { cents } from "@/lib/ledger/rules/lines";
import { splitPurchaseSubtotal } from "@/lib/ledger/rules/purchases";
import { HELD_SQL } from "@/lib/ledger/sql";
import { runChecks } from "./run";
import type { Check, CheckFailure, ReconcileDb } from "./types";

// ---------------------------------------------------------------------------
// The nightly journal check (books 2d, Decision 15). Does the journal agree
// with the ledgers the app already keeps? Held amounts (the line's own
// currency, debit +, credit −) are compared with bank and party balances, so a
// USD rounding residue never fails a check; stock is compared in USD, movement
// by movement, the way the rules booked it.
// ---------------------------------------------------------------------------

/** A line's held amount, signed: + on the debit side. */
const HELD = HELD_SQL;

/** The entry is POSTED, not a reversal, and not reversed. */
const ACTIVE = `e."status" = 'POSTED' AND e."kind" <> 'REVERSAL'
  AND NOT EXISTS (SELECT 1 FROM "JournalEntry" r WHERE r."reversesId" = e."id")`;

/** These checks receive the app's client or a transaction; the ones written in TypeScript need its models. */
const asTx = (db: ReconcileDb) => db as unknown as Prisma.TransactionClient;

const journalCash: Check = {
  key: "journal-cash",
  title: "Each cash account in the journal equals its bank balance and what that money cost",
  run: (db) =>
    db.$queryRawUnsafe<CheckFailure[]>(`
      SELECT a."id" AS "accountId", a."ref" AS "ref", a."currency"::text AS "currency",
             a."balance"::text AS "balance", COALESCE(j.held, 0)::text AS "journal",
             a."bookWorthMain"::text AS "bookWorth", COALESCE(j.usd, 0)::text AS "journalWorth"
      FROM "BankAccount" a
      LEFT JOIN (
        SELECT la."systemKey", SUM(${HELD}) AS held, SUM(l."debitMain" - l."creditMain") AS usd
        FROM "JournalLine" l JOIN "LedgerAccount" la ON la."id" = l."accountId"
        WHERE la."systemKey" LIKE 'cash:%'
        GROUP BY la."systemKey"
      ) j ON j."systemKey" = 'cash:' || a."id"
      WHERE a."balance" <> COALESCE(j.held, 0) OR a."bookWorthMain" <> COALESCE(j.usd, 0)
      ORDER BY a."ref"`),
};

// 2c Decision 9: loans share CreditBalance with trade debt, so accounts are
// compared in groups per party, currency and side.
const journalParties: Check = {
  key: "journal-parties",
  title: "Party accounts in the journal equal the party balances",
  run: (db) =>
    db.$queryRawUnsafe<CheckFailure[]>(`
      WITH j AS (
        SELECT l."counterpartyId" AS cp, l."currency" AS currency,
               CASE WHEN la."systemKey" IN ('receivables', 'loansGiven') THEN 'RECEIVABLE' ELSE 'PAYABLE' END AS dir,
               SUM(CASE WHEN la."systemKey" IN ('receivables', 'loansGiven') THEN ${HELD} ELSE -${HELD} END) AS held
        FROM "JournalLine" l JOIN "LedgerAccount" la ON la."id" = l."accountId"
        WHERE la."systemKey" IN ('receivables', 'loansGiven', 'payables', 'customerCredit', 'loansTaken')
        GROUP BY 1, 2, 3
      ), b AS (
        SELECT "counterpartyId" AS cp, "currency", "direction"::text AS dir, "balance" FROM "CreditBalance"
      )
      SELECT COALESCE(j.cp, b.cp, '(none)') AS "counterpartyId", COALESCE(j.currency, b.currency)::text AS "currency",
             COALESCE(j.dir, b.dir) AS "direction", COALESCE(b."balance", 0)::text AS "balance",
             COALESCE(j.held, 0)::text AS "journal"
      FROM j FULL OUTER JOIN b ON j.cp = b.cp AND j.currency = b.currency AND j.dir = b.dir
      WHERE COALESCE(b."balance", 0) <> COALESCE(j.held, 0)
      ORDER BY 1, 2, 3`),
};

// gaps.md "the 2d stock check must add up movements": each movement at the
// value its rule booked. A movement with no stored cost was valued by the
// loader's fill, so its share is read back from its own entry.
const journalStock: Check = {
  key: "journal-stock",
  title: "The stock account per product equals its movements' values",
  run: (db) =>
    db.$queryRawUnsafe<CheckFailure[]>(`
      WITH stock AS (
        SELECT l."productId", l."entryId", (l."debitMain" - l."creditMain") AS usd
        FROM "JournalLine" l JOIN "LedgerAccount" la ON la."id" = l."accountId"
        WHERE la."systemKey" = 'stock'
      ), active AS (
        SELECT e."id", e."sourceType", e."sourceId" FROM "JournalEntry" e WHERE ${ACTIVE}
      ), mv AS (
        SELECT m."productId",
               CASE
                 WHEN m."unitCostMain" IS NOT NULL THEN SIGN(m."qtyDelta") * ROUND(ABS(m."qtyDelta") * m."unitCostMain", 2)
                 WHEN m."sourceType" IS NULL OR m."sourceType" = 'MANUAL' THEN COALESCE((
                   SELECT SUM(s.usd) FROM stock s JOIN active a ON a."id" = s."entryId"
                   WHERE a."sourceType" = 'STOCK_MOVEMENT' AND a."sourceId" = m."id" AND s."productId" = m."productId"), 0)
                 WHEN m."sourceType" = 'CREDIT_NOTE' THEN COALESCE((
                   SELECT SUM(s.usd) FROM stock s JOIN active a ON a."id" = s."entryId"
                   WHERE a."sourceType" = 'CREDIT_NOTE' AND a."sourceId" = m."sourceId" AND s."productId" = m."productId"), 0)
                 ELSE 0
               END AS usd
        FROM "StockMovement" m
        WHERE m."transferId" IS NULL AND m."type" NOT IN ('TRANSFER_IN', 'TRANSFER_OUT')
      ), late AS (
        -- Books 3d: a late landed cost's stock share, per product.
        SELECT "productId", "stockMain" AS usd FROM "LandedCostAdjustmentLine"
      ), expected AS (
        SELECT "productId", SUM(usd) AS usd
        FROM (SELECT "productId", usd FROM mv UNION ALL SELECT "productId", usd FROM late) x
        GROUP BY 1
      ), booked AS (
        SELECT "productId", SUM(usd) AS usd FROM stock GROUP BY 1
      )
      SELECT COALESCE(x."productId", k."productId", '(none)') AS "productId",
             COALESCE(x.usd, 0)::text AS "movements", COALESCE(k.usd, 0)::text AS "journal"
      FROM expected x FULL OUTER JOIN booked k ON k."productId" = x."productId"
      WHERE COALESCE(x.usd, 0) <> COALESCE(k.usd, 0)
      ORDER BY 1`),
};

// Goods still on the way: per validated vendor invoice, its goods share and
// landed costs less what its receipts and late landed-cost adjustments moved —
// zero once the order is fully received, since the last receipt empties it
// (2b Decision 9).
const journalTransit: Check = {
  key: "journal-transit",
  title: "Goods in transit equals what was bought and not yet received",
  async run(db) {
    const tx = asTx(db);
    const ctx = loadCtx(tx);
    const invoices = await tx.invoice.findMany({
      where: { direction: "PURCHASE", type: "INVOICE", status: { notIn: ["DRAFT", "CANCELLED"] } },
      include: {
        lines: { select: { productId: true, lineSubtotal: true } },
        order: {
          include: {
            lines: { select: { productId: true, quantity: true } },
            receipts: { where: { status: "VALIDATED" }, include: { lines: true } },
          },
        },
      },
    });
    let expected = new Prisma.Decimal(0);
    for (const inv of invoices) {
      const received = new Map<string, Prisma.Decimal>();
      let movedMain = new Prisma.Decimal(0);
      for (const r of inv.order?.receipts ?? []) {
        for (const l of r.lines) {
          received.set(l.productId, (received.get(l.productId) ?? new Prisma.Decimal(0)).plus(l.quantity));
          movedMain = movedMain.plus(cents(l.quantity.times(l.unitCostMain ?? 0)));
        }
      }
      const lines = inv.order?.lines.filter((l) => l.productId) ?? [];
      const done = lines.length > 0 && lines.every((l) => (received.get(l.productId!) ?? new Prisma.Decimal(0)).gte(l.quantity));
      if (done) continue;
      const u = await invoiceMain(inv, ctx, []);
      if (u.subtotalMain === null) continue;
      let left = splitPurchaseSubtotal(u.subtotalMain, inv.lines).goodsMain;
      const landed = await tx.landedCostLine.findMany({ where: { landedCost: { invoiceId: inv.id } }, select: { amountMain: true } });
      for (const l of landed) left = left.plus(l.amountMain ?? 0);
      // Books 3d: what late landed-cost adjustments already moved out of transit.
      const adjusted = await tx.landedCostAdjustment.aggregate({ where: { invoiceId: inv.id }, _sum: { transitMain: true } });
      left = left.minus(adjusted._sum.transitMain ?? 0);
      expected = expected.plus(left.minus(movedMain));
    }
    const [row] = await db.$queryRawUnsafe<{ usd: string | null }[]>(`
      SELECT SUM(l."debitMain" - l."creditMain")::text AS usd
      FROM "JournalLine" l JOIN "LedgerAccount" la ON la."id" = l."accountId"
      WHERE la."systemKey" = 'goodsInTransit'`);
    const journal = new Prisma.Decimal(row?.usd ?? 0);
    return journal.equals(expected) ? [] : [{ expected: expected.toFixed(2), journal: journal.toFixed(2) }];
  },
};

// gaps.md "what the 2d nightly check must compare": what is still owed on
// expenses, salaries, advances and landed costs, by held amount.
const journalToPay: Check = {
  key: "journal-to-pay",
  title: "Amounts to pay and advances in the journal equal their documents",
  run: (db) =>
    db.$queryRawUnsafe<CheckFailure[]>(`
      WITH j AS (
        SELECT la."systemKey" AS account, COALESCE(l."employeeId", '') AS who, l."currency" AS currency,
               SUM(CASE WHEN la."systemKey" = 'salaryAdvances' THEN ${HELD} ELSE -${HELD} END) AS held
        FROM "JournalLine" l JOIN "LedgerAccount" la ON la."id" = l."accountId"
        WHERE la."systemKey" IN ('expensesToPay', 'salariesToPay', 'salaryAdvances', 'landedCostsToPay')
        GROUP BY 1, 2, 3
      ), d AS (
        SELECT 'expensesToPay' AS account, '' AS who, "currency", SUM("amount" - "paidAmount") AS owed
        FROM "Expense" GROUP BY "currency"
        UNION ALL
        SELECT 'salariesToPay', "employeeId", "currency", SUM("grossSalary" - "paidAmount" - "advanceDeducted")
        FROM "Payslip" GROUP BY "employeeId", "currency"
        UNION ALL
        SELECT 'salaryAdvances', "id", "currency", "advanceOutstanding" FROM "Employee"
        UNION ALL
        SELECT 'landedCostsToPay', '', "currency", SUM("amount" - "paidAmount")
        FROM "LandedCostLine" GROUP BY "currency"
      )
      SELECT COALESCE(j.account, d.account) AS "account", COALESCE(j.who, d.who) AS "employeeId",
             COALESCE(j.currency, d.currency)::text AS "currency",
             COALESCE(d.owed, 0)::text AS "documents", COALESCE(j.held, 0)::text AS "journal"
      FROM j FULL OUTER JOIN d ON j.account = d.account AND j.who = d.who AND j.currency = d.currency
      WHERE COALESCE(d.owed, 0) <> COALESCE(j.held, 0)
      ORDER BY 1, 2, 3`),
};

// A missing post must not look like a balance difference: every source the
// replay would post has an entry, an open failure, or is worth nothing.
const journalCoverage: Check = {
  key: "journal-coverage",
  title: "Every business row has a journal entry or an open failure",
  async run(db) {
    const tx = asTx(db);
    const { steps } = await listSources(tx);
    const key = (t: string, id: string) => `${t}\u0000${id}`;
    const posted = new Set(
      (await tx.journalEntry.findMany({ where: { status: "POSTED", kind: { not: "REVERSAL" } }, select: { sourceType: true, sourceId: true } }))
        .map((e) => key(e.sourceType ?? "", e.sourceId ?? "")),
    );
    const failed = new Set(
      (await tx.journalFailure.findMany({ where: { resolvedAt: null }, select: { sourceType: true, sourceId: true } }))
        .map((f) => key(f.sourceType, f.sourceId)),
    );
    const ctx = loadCtx(tx);
    const out: CheckFailure[] = [];
    for (const s of steps) {
      if (s.undo) continue;
      const k = key(s.sourceType, s.sourceId);
      if (posted.has(k) || failed.has(k)) continue;
      // Worth nothing: the rule gives no lines, so there is nothing to post.
      const loader = loaderFor(s.sourceType);
      const empty = loader
        ? await loader(tx, s.sourceId, ctx).then((r) => r.entry.lines.length === 0, () => false)
        : false;
      if (!empty) out.push({ sourceType: s.sourceType, sourceId: s.sourceId, date: s.date.toISOString() });
    }
    return out;
  },
};

/** Run on their own (`db:reconcile --journal`), not with CHECKS: they need the journal switched on. */
export const JOURNAL_CHECKS: Check[] = [journalCash, journalParties, journalStock, journalTransit, journalToPay, journalCoverage];

/** Runs the journal checks and records the run for the dashboard badge (Decision 16). */
export async function recordJournalCheck(db: PrismaClient) {
  const results = await runChecks(db, JOURNAL_CHECKS);
  const summary = Object.fromEntries(results.map((r) => [r.key, r.failures.length]));
  const failureCount = results.reduce((s, r) => s + r.failures.length, 0);
  const run = await db.journalCheckRun.create({ data: { ok: failureCount === 0, failureCount, summary } });
  return { ...run, results };
}
