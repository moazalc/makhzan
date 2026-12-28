import { Prisma, type PrismaClient } from "@/lib/generated/prisma/client";
import { avgMainBefore } from "@/lib/cost-usd";
import { loadCostEvents } from "@/lib/reconcile/cost-usd";
import { runChecks } from "@/lib/reconcile/run";
import type { Check, CheckResult } from "@/lib/reconcile/types";
import { loadCtx } from "./load/fill";
import { matchOldPair } from "./load/money";
import { settleBookWorth, type SettledWorth } from "./settle-worth";
import { postSource, unpostSource } from "./shadow";
import type { Fill, SourceType } from "./source";

// ---------------------------------------------------------------------------
// The history replay (books 2d, Decision 17). Every past source goes through
// postSource, the same function live posting uses, in time order. One
// transaction: a dry run is the same run rolled back, and --apply commits only
// when every journal check passes on the uncommitted result. Rerunnable: a
// source that already has an entry is skipped; one with an open failure is
// simply tried again.
// ---------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;

export type Step = {
  sourceType: SourceType;
  sourceId: string;
  /** Orders the replay; the entry's own date comes from its rule. */
  date: Date;
  createdAt: Date;
  /** An undo: reverse the source's active entry, dated `date`. */
  undo?: { reason: string };
};

export type Tally = { posted: number; skipped: number; empty: number; failed: number; undone: number };

export type ReplayReport = {
  applied: boolean;
  totals: Tally;
  bySource: Record<string, Tally & { failedByCode: Record<string, number> }>;
  failed: { sourceType: string; sourceId: string; code: string; message: string }[];
  fills: Fill[];
  /** What the gaps list asks to have counted before the first production replay. */
  counts: { OLD_SALARY_CASH: number; OLD_EXPENSE_CREDIT: number; unpairedCrossed: number; cancelledInvoices: number };
  /** Accounts given their starting book worth, and what each posted to exchange gain/loss. */
  worth: SettledWorth[];
  checks: CheckResult[];
};

const ORDER: SourceType[] = [
  "MANUAL_CASH", "PARTY_ENTRY", "STOCK_MOVEMENT", "INVOICE", "LANDED_COST", "RECEIPT", "LANDED_COST_ADJUSTMENT", "DELIVERY",
  "PAYMENT", "INVOICE_DISCOUNT", "CREDIT_NOTE", "CREDIT_NOTE_REFUND", "LANDED_COST_PAYMENT",
  "EXPENSE", "EXPENSE_PAYMENT", "PAYSLIP", "SALARY_ADVANCE", "ADVANCE_REPAYMENT", "SALARY_PAYMENT",
  "LOAN", "LOAN_REPAYMENT", "BANK_TRANSFER", "PARTY_SETTLEMENT", "OLD_SALARY_CASH", "OLD_EXPENSE_CREDIT",
];

const MANUAL_CASH_TYPES = ["OPENING", "ADJUSTMENT", "MANUAL_IN", "MANUAL_OUT", "OWNER_IN", "OWNER_OUT"] as const;

/** Every postable source, plus the undo steps for things undone since. */
export async function listSources(
  tx: Tx,
): Promise<{ steps: Step[]; counts: { OLD_SALARY_CASH: number; OLD_EXPENSE_CREDIT: number } }> {
  const steps: Step[] = [];
  const add = (sourceType: SourceType, rows: { id: string; date: Date; createdAt: Date }[]) => {
    for (const r of rows) steps.push({ sourceType, sourceId: r.id, date: r.date, createdAt: r.createdAt });
  };

  const invoices = await tx.invoice.findMany({
    where: { status: { notIn: ["DRAFT", "CANCELLED"] } },
    select: { id: true, type: true, date: true, validatedAt: true, createdAt: true },
  });
  for (const i of invoices) {
    steps.push({ sourceType: i.type === "CREDIT_NOTE" ? "CREDIT_NOTE" : "INVOICE", sourceId: i.id, date: i.date, createdAt: i.validatedAt ?? i.createdAt });
  }
  const deliveries = await tx.delivery.findMany({ where: { status: "VALIDATED" }, select: { id: true, deliveredAt: true, createdAt: true } });
  add("DELIVERY", deliveries.map((d) => ({ id: d.id, date: d.deliveredAt ?? d.createdAt, createdAt: d.createdAt })));
  const receipts = await tx.receipt.findMany({ where: { status: "VALIDATED" }, select: { id: true, receivedAt: true, createdAt: true } });
  add("RECEIPT", receipts.map((r) => ({ id: r.id, date: r.receivedAt ?? r.createdAt, createdAt: r.createdAt })));

  const adjustments = await tx.landedCostAdjustment.findMany({ select: { id: true, date: true, createdAt: true } });
  add("LANDED_COST_ADJUSTMENT", adjustments);

  const payments = await tx.accountTransaction.findMany({
    where: { invoiceAllocations: { some: {} } },
    select: { id: true, valueDate: true, createdAt: true },
  });
  add("PAYMENT", payments.map((t) => ({ id: t.id, date: t.valueDate, createdAt: t.createdAt })));

  const discounts = await tx.invoiceDiscount.findMany({ select: { id: true, date: true, createdAt: true, cancelledAt: true } });
  for (const d of discounts) {
    steps.push({ sourceType: "INVOICE_DISCOUNT", sourceId: d.id, date: d.date, createdAt: d.createdAt });
    if (d.cancelledAt) {
      steps.push({ sourceType: "INVOICE_DISCOUNT", sourceId: d.id, date: d.cancelledAt, createdAt: d.cancelledAt, undo: { reason: "Discount undone" } });
    }
  }

  const cash = await tx.accountTransaction.findMany({
    where: {
      OR: [
        { sourceType: "CREDIT_NOTE_REFUND" },
        { type: "EXPENSE" },
        { type: { in: [...MANUAL_CASH_TYPES] }, sourceType: "MANUAL" },
        { type: "SALARY" },
      ],
    },
    select: { id: true, type: true, sourceType: true, sourceId: true, valueDate: true, createdAt: true },
  });
  const salaryPaymentIds = new Set(
    (await tx.salaryPayment.findMany({ select: { id: true } })).map((s) => s.id),
  );
  let oldSalaryCash = 0;
  for (const t of cash) {
    const row = { id: t.id, date: t.valueDate, createdAt: t.createdAt };
    if (t.sourceType === "CREDIT_NOTE_REFUND") add("CREDIT_NOTE_REFUND", [row]);
    else if (t.type === "EXPENSE") add("EXPENSE_PAYMENT", [row]);
    else if (t.type === "SALARY") {
      if (!t.sourceId || !salaryPaymentIds.has(t.sourceId)) {
        oldSalaryCash++;
        add("OLD_SALARY_CASH", [row]);
      }
    } else add("MANUAL_CASH", [row]);
  }

  const landed = await tx.landedCost.findMany({ select: { id: true, date: true, createdAt: true } });
  add("LANDED_COST", landed);
  const lcp = await tx.landedCostPayment.findMany({
    select: { id: true, createdAt: true, cashTxn: { select: { valueDate: true } }, creditEntry: { select: { valueDate: true } } },
  });
  add("LANDED_COST_PAYMENT", lcp.map((p) => ({ id: p.id, date: p.cashTxn?.valueDate ?? p.creditEntry?.valueDate ?? p.createdAt, createdAt: p.createdAt })));

  const moves = await tx.stockMovement.findMany({
    where: { OR: [{ sourceType: null }, { sourceType: "MANUAL" }], type: { in: ["INITIAL", "PURCHASE_IN", "ADJUSTMENT"] } },
    select: { id: true, createdAt: true },
  });
  add("STOCK_MOVEMENT", moves.map((m) => ({ id: m.id, date: m.createdAt, createdAt: m.createdAt })));

  add("EXPENSE", await tx.expense.findMany({ select: { id: true, date: true, createdAt: true } }));
  const slips = await tx.payslip.findMany({ select: { id: true, createdAt: true } });
  add("PAYSLIP", slips.map((p) => ({ id: p.id, date: p.createdAt, createdAt: p.createdAt })));
  add("SALARY_PAYMENT", await tx.salaryPayment.findMany({ select: { id: true, date: true, createdAt: true } }));
  add("SALARY_ADVANCE", await tx.salaryAdvance.findMany({ select: { id: true, date: true, createdAt: true } }));
  add("ADVANCE_REPAYMENT", await tx.advanceRepayment.findMany({ select: { id: true, date: true, createdAt: true } }));

  const loans = await tx.loan.findMany({ select: { id: true, date: true, createdAt: true, status: true } });
  add("LOAN", loans);
  const loanReversals = await tx.creditEntry.findMany({
    where: { type: "ADJUSTMENT", sourceType: "LOAN", sourceId: { in: loans.filter((l) => l.status === "REVERSED").map((l) => l.id) } },
    select: { sourceId: true, valueDate: true, createdAt: true },
  });
  for (const r of loanReversals) {
    steps.push({ sourceType: "LOAN", sourceId: r.sourceId!, date: r.valueDate, createdAt: r.createdAt, undo: { reason: "Loan reversed" } });
  }

  const credit = await tx.creditEntry.findMany({
    where: {
      OR: [
        { type: "LOAN_REPAID" },
        { sourceType: "MANUAL", cashTxnId: null, type: { in: ["OPENING", "ADJUSTMENT"] }, pairedWithId: null },
        { type: "ACCRUED", sourceType: "EXPENSE" },
      ],
    },
    include: { reversalOf: { select: { amountDelta: true } }, pairedBy: { select: { id: true } } },
  });
  // Old crossed undos: the row with no link is booked with its reversal, never alone.
  const pairedByMatch = new Set<string>();
  for (const e of credit) {
    if (e.sourceType === "MANUAL" && e.reversalOf && !e.pairedBy && e.amountDelta.abs().lt(e.reversalOf.amountDelta.abs())) {
      const pair = await matchOldPair(tx, e, e.reversalOf.amountDelta.abs().minus(e.amountDelta.abs()));
      if (pair) pairedByMatch.add(pair.id);
    }
  }
  let oldExpenseCredit = 0;
  for (const e of credit) {
    const row = { id: e.id, date: e.valueDate, createdAt: e.createdAt };
    if (e.type === "LOAN_REPAID") add("LOAN_REPAYMENT", [row]);
    else if (e.type === "ACCRUED") {
      oldExpenseCredit++;
      add("OLD_EXPENSE_CREDIT", [row]);
    } else if (!pairedByMatch.has(e.id)) add("PARTY_ENTRY", [row]);
  }

  const transfers = await tx.accountTransfer.findMany({
    select: { id: true, valueDate: true, createdAt: true, reversalOfId: true, reversedBy: { select: { valueDate: true, createdAt: true } } },
  });
  for (const t of transfers) {
    if (t.reversalOfId) continue; // a reversal posts nothing; it undoes the original
    steps.push({ sourceType: "BANK_TRANSFER", sourceId: t.id, date: t.valueDate, createdAt: t.createdAt });
    if (t.reversedBy) {
      steps.push({ sourceType: "BANK_TRANSFER", sourceId: t.id, date: t.reversedBy.valueDate, createdAt: t.reversedBy.createdAt, undo: { reason: "Transfer reversed" } });
    }
  }
  const settlements = await tx.partySettlement.findMany({ select: { id: true, valueDate: true, createdAt: true } });
  add("PARTY_SETTLEMENT", settlements.map((p) => ({ id: p.id, date: p.valueDate, createdAt: p.createdAt })));

  steps.sort(
    (a, b) =>
      a.date.getTime() - b.date.getTime() ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      Number(!!a.undo) - Number(!!b.undo) ||
      ORDER.indexOf(a.sourceType) - ORDER.indexOf(b.sourceType) ||
      (a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0),
  );
  return { steps, counts: { OLD_SALARY_CASH: oldSalaryCash, OLD_EXPENSE_CREDIT: oldExpenseCredit } };
}

class Rollback extends Error {
  constructor(public readonly report: ReplayReport) {
    super("rollback");
  }
}

/** Movement id → the USD average it happened at, over every product (lib/cost-usd.ts). */
async function movementAverages(tx: Tx): Promise<Map<string, Prisma.Decimal | null>> {
  const out = new Map<string, Prisma.Decimal | null>();
  for (const events of (await loadCostEvents(tx)).values()) {
    for (const [id, avg] of avgMainBefore(events)) out.set(id, avg);
  }
  return out;
}

const blank = (): Tally & { failedByCode: Record<string, number> } => ({ posted: 0, skipped: 0, empty: 0, failed: 0, undone: 0, failedByCode: {} });

export async function replayJournal(
  prisma: PrismaClient,
  opts: { apply: boolean; checks: Check[]; timeoutMs?: number },
): Promise<ReplayReport> {
  try {
    return await prisma.$transaction(
      async (tx) => {
        const averages = await movementAverages(tx);
        const ctx = loadCtx(tx, { avgMainBefore: (id) => averages.get(id) });
        const { steps, counts } = await listSources(tx);
        const report: ReplayReport = {
          applied: false,
          totals: { posted: 0, skipped: 0, empty: 0, failed: 0, undone: 0 },
          bySource: {},
          failed: [],
          fills: [],
          counts: { ...counts, unpairedCrossed: 0, cancelledInvoices: await tx.invoice.count({ where: { status: "CANCELLED" } }) },
          worth: [],
          checks: [],
        };
        const tally = (type: string, key: keyof Tally) => {
          (report.bySource[type] ??= blank())[key]++;
          report.totals[key]++;
        };

        for (const step of steps) {
          const { sourceType, sourceId } = step;
          if (step.undo) {
            const r = await unpostSource(tx, sourceType, sourceId, { date: step.date, reason: step.undo.reason, force: "SHADOW" });
            if (r.status === "POSTED") tally(sourceType, "undone");
            continue;
          }
          const posted = await tx.journalEntry.findFirst({
            where: { sourceType, sourceId, status: "POSTED", kind: { not: "REVERSAL" } },
            select: { id: true },
          });
          if (posted) {
            tally(sourceType, "skipped");
            continue;
          }
          const r = await postSource(tx, sourceType, sourceId, { force: "SHADOW", ctx });
          report.fills.push(...(r.fills ?? []));
          if (r.status === "POSTED") tally(sourceType, "posted");
          else if (r.status === "EMPTY") tally(sourceType, "empty");
          else if (r.status === "FAILED" && r.error) {
            tally(sourceType, "failed");
            const by = report.bySource[sourceType].failedByCode;
            by[r.error.code] = (by[r.error.code] ?? 0) + 1;
            report.failed.push({ sourceType, sourceId, ...r.error });
            if (/unpaired crossed reversal/.test(r.error.message)) report.counts.unpairedCrossed++;
          }
        }

        // Cash from before book worth starts at the latest rate (settle-worth.ts).
        report.worth = await settleBookWorth(tx, { journal: true });

        report.checks = await runChecks(tx, opts.checks);
        const passed = report.checks.every((c) => c.ok);
        if (!opts.apply || !passed) throw new Rollback(report);
        report.applied = true;
        return report;
      },
      { timeout: opts.timeoutMs ?? 30 * 60_000, maxWait: 60_000 },
    );
  } catch (e) {
    if (e instanceof Rollback) return e.report;
    throw e;
  }
}
