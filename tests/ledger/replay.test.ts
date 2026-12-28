import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { setJournalMode } from "../helpers/ledger";
import { usdFlow } from "../helpers/reconcile-flow";
import { lateLandedCost, lateOrder, rate10 } from "../helpers/late-landed";
import { listSources, replayJournal } from "@/lib/ledger/replay";
import { undoDiscount } from "@/modules/invoices/service";
import { createAccount, createTransfer, reverseTransfer } from "@/modules/banking/service";

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

/** Every journal line as a comparable string, grouped by source, ignoring ids and numbers. */
async function snapshot(): Promise<string[]> {
  const lines = await prisma.journalLine.findMany({
    include: { account: { select: { code: true } }, entry: { select: { sourceType: true, sourceId: true, kind: true } } },
  });
  return lines
    .map((l) =>
      [
        l.entry.sourceType, l.entry.sourceId, l.entry.kind, l.account.code,
        l.debitMain.toFixed(2), l.creditMain.toFixed(2), l.amount.toFixed(2), l.currency, l.rate.toString(),
        l.counterpartyId ?? "", l.productId ?? "", l.bankAccountId ?? "", l.employeeId ?? "",
      ].join("|"),
    )
    .sort();
}

async function transit(): Promise<string> {
  const lines = await prisma.journalLine.findMany({ where: { account: { systemKey: "goodsInTransit" } } });
  return lines.reduce((t, l) => t.plus(l.debitMain).minus(l.creditMain), new Prisma.Decimal(0)).toFixed(2);
}

async function purgeJournal() {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL makhzan.ledger_purge = 'on'`);
    await tx.journalLine.deleteMany();
    await tx.journalEntry.deleteMany({ where: { kind: "REVERSAL" } });
    await tx.journalEntry.deleteMany();
    await tx.journalFailure.deleteMany();
  });
}

describe("history replay", () => {
  it("replay reproduces live posting", async () => {
    await setJournalMode("SHADOW");
    await usdFlow();
    const live = await snapshot();
    expect(live.length).toBeGreaterThan(20);
    await purgeJournal();
    await setJournalMode("OFF");

    const report = await replayJournal(prisma, { apply: true, checks: [] });
    expect(report.applied).toBe(true);
    expect(await snapshot()).toEqual(live);
    expect(report.failed).toEqual([]);
  });

  it("a late landed cost adjustment replays at its date, after the receipt", async () => {
    await setJournalMode("SHADOW");
    await rate10();
    await lateLandedCost();
    const only = (rows: string[]) => rows.filter((r) => r.startsWith("LANDED_COST_ADJUSTMENT|"));
    const full = await snapshot();
    const live = only(full);
    expect(live).toHaveLength(2);
    const { steps } = await prisma.$transaction((tx) => listSources(tx));
    const at = (t: string) => steps.findIndex((s) => s.sourceType === t);
    expect(at("LANDED_COST_ADJUSTMENT")).toBeGreaterThan(-1);
    expect(at("LANDED_COST_ADJUSTMENT")).toBeGreaterThan(at("RECEIPT"));
    await purgeJournal();
    await setJournalMode("OFF");
    const report = await replayJournal(prisma, { apply: true, checks: [] });
    expect(report.failed).toEqual([]);
    expect(await snapshot()).toEqual(full);
  });

  it("completing receipt after a late cost leaves transit at zero, live and on replay", async () => {
    await setJournalMode("SHADOW");
    await rate10();
    const s = await lateOrder();
    await s.receive("4");
    const lc = await s.landed("100");
    await s.sell(2);
    await s.receive("6");
    expect(await transit()).toBe("0.00");
    // A change after the order completed: the completing receipt must not see it on replay.
    await s.edit(lc.id, "150");
    await s.sell(3);
    await s.remove(lc.id);
    expect(await transit()).toBe("0.00");
    expect(await prisma.landedCostAdjustment.count()).toBe(3);
    // The deleted landed cost's own post and reversals net to nothing and have
    // no row left to replay from; everything else must come back the same.
    const live = (await snapshot()).filter((r) => !r.startsWith(`LANDED_COST|${lc.id}|`));

    await purgeJournal();
    await setJournalMode("OFF");
    const report = await replayJournal(prisma, { apply: true, checks: [] });
    expect(report.failed).toEqual([]);
    expect(await snapshot()).toEqual(live);
    expect(await transit()).toBe("0.00");
  });

  it("a dry run leaves the journal empty", async () => {
    await usdFlow();
    const report = await replayJournal(prisma, { apply: false, checks: [] });
    expect(report.applied).toBe(false);
    expect(report.totals.posted).toBeGreaterThan(10);
    expect(await prisma.journalEntry.count()).toBe(0);
    expect(await prisma.journalFailure.count()).toBe(0);
  });

  it("replay skips posted sources and retries failures", async () => {
    await usdFlow();
    const first = await replayJournal(prisma, { apply: true, checks: [] });
    const entries = await prisma.journalEntry.count();
    // A failure left open for a source that has since become postable.
    const expense = await prisma.expense.findFirstOrThrow();
    const active = await prisma.journalEntry.findFirstOrThrow({ where: { sourceType: "EXPENSE", sourceId: expense.id } });
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL makhzan.ledger_purge = 'on'`);
      await tx.journalLine.deleteMany({ where: { entryId: active.id } });
      await tx.journalEntry.delete({ where: { id: active.id } });
    });
    await prisma.journalFailure.create({ data: { sourceType: "EXPENSE", sourceId: expense.id, action: "POST", code: "MISSING_USD", message: "m" } });

    const second = await replayJournal(prisma, { apply: true, checks: [] });
    expect(second.totals.posted).toBe(1);
    expect(second.totals.skipped).toBe(first.totals.posted - 1);
    expect(await prisma.journalEntry.count()).toBe(entries);
    expect(await prisma.journalFailure.count({ where: { resolvedAt: null } })).toBe(0);
  });

  it("undone things replay as a post and a reversal", async () => {
    const { discountedId } = await usdFlow();
    const d = await prisma.invoiceDiscount.findFirstOrThrow({ where: { invoiceId: discountedId } });
    await undoDiscount(d.id);
    const a = await createAccount({ name: "A", type: "CASH", currency: "LYD", isDefault: false, openingBalance: "1000" });
    const b = await createAccount({ name: "B", type: "CASH", currency: "LYD", isDefault: false });
    const tr = await createTransfer({ fromAccountId: a.id, toAccountId: b.id, fromAmount: "500" });
    const rev = await reverseTransfer(tr.id);

    await replayJournal(prisma, { apply: true, checks: [] });
    for (const [type, id] of [["INVOICE_DISCOUNT", d.id], ["BANK_TRANSFER", tr.id]] as const) {
      const rows = await prisma.journalEntry.findMany({ where: { sourceType: type, sourceId: id } });
      expect(rows.map((r) => r.kind).sort()).toEqual(["AUTO", "REVERSAL"]);
    }
    expect(await prisma.journalEntry.count({ where: { sourceId: rev.id } })).toBe(0);
  });

  it("the report counts what needs a rule of its own", async () => {
    await usdFlow();
    const report = await replayJournal(prisma, { apply: false, checks: [] });
    expect(report.counts).toMatchObject({ OLD_SALARY_CASH: 0, OLD_EXPENSE_CREDIT: 0 });
  });
});

describe("history replay gated on the journal checks", () => {
  it("a replay of a full scenario passes every journal check and applies", async () => {
    const { JOURNAL_CHECKS } = await import("@/lib/reconcile/journal");
    await usdFlow({ partyOpenings: true });
    const report = await replayJournal(prisma, { apply: true, checks: JOURNAL_CHECKS });
    expect(report.checks.filter((c) => !c.ok).map((c) => c.key)).toEqual([]);
    expect(report.applied).toBe(true);
  });

  it("a failing check rolls an apply back", async () => {
    const { JOURNAL_CHECKS } = await import("@/lib/reconcile/journal");
    await usdFlow(); // its raw party rows have no journal source
    const report = await replayJournal(prisma, { apply: true, checks: JOURNAL_CHECKS });
    expect(report.applied).toBe(false);
    expect(await prisma.journalEntry.count()).toBe(0);
  });
});
