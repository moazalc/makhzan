import { perMain as toRate } from "../helpers/rates";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeProduct } from "../helpers/fixtures";
import { setJournalMode } from "../helpers/ledger";
import { usdFlow } from "../helpers/reconcile-flow";
import { moveToMainCurrency } from "@/lib/backfill/main-currency";
import { replayJournal } from "@/lib/ledger/replay";
import { CHECKS } from "@/lib/reconcile/checks";
import { JOURNAL_CHECKS } from "@/lib/reconcile/journal";
import { runChecks } from "@/lib/reconcile/run";
import { createExpense, createExpenseCategory } from "@/modules/banking/service";
import { postManualTransaction } from "@/modules/banking/manual";
import { netMain, openFailures } from "../ledger/live/helpers";

// A client with history from before book worth, moved onto the main currency.

/** The database as an existing client has it: no account or movement knows what its money cost. */
async function forgetWorth() {
  await prisma.accountTransaction.updateMany({ data: { bookWorthDeltaMain: null, fxGainLossMain: null } });
  await prisma.bankAccount.updateMany({ data: { bookWorthMain: null } });
}

async function rate(perMain: string) {
  await prisma.currencyRate.create({ data: { currency: "LYD", rateToMain: toRate(perMain), effectiveFrom: new Date() } });
}

const failing = async () =>
  [...(await runChecks(prisma, CHECKS)), ...(await runChecks(prisma, JOURNAL_CHECKS))].filter((c) => !c.ok).map((c) => c.key);

const lydAccount = () =>
  prisma.bankAccount.findFirstOrThrow({ where: { currency: "LYD", balance: { gt: 0 } }, orderBy: { balance: "desc" } });

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await setJournalMode("SHADOW");
});

describe("moving a client to the main currency", () => {
  it("shows the exchange difference first, posts the same one, and only once", async () => {
    await usdFlow({ partyOpenings: true });
    await forgetWorth();
    await rate("8");
    const entries = await prisma.journalEntry.count();
    const booked = Number(await netMain("realisedFx"));

    const dry = await moveToMainCurrency(prisma, { apply: false });
    expect(dry.applied).toBe(false);
    expect(dry.checks.filter((c) => !c.ok)).toEqual([]);
    expect(dry.changed).toEqual([]);
    expect(dry.exchangeDifference.isZero()).toBe(false);
    expect(await prisma.journalEntry.count()).toBe(entries);
    expect((await lydAccount()).bookWorthMain).toBeNull();

    const real = await moveToMainCurrency(prisma, { apply: true });
    expect(real.applied).toBe(true);
    expect(real.exchangeDifference.toFixed(2)).toBe(dry.exchangeDifference.toFixed(2));
    const lyd = await lydAccount();
    expect(lyd.bookWorthMain!.toFixed(2)).toBe(lyd.balance.div(8).toFixed(2));
    // A loss sits on the debit side.
    expect(Number(await netMain("realisedFx"))).toBeCloseTo(booked - Number(real.exchangeDifference), 2);
    expect(await failing()).toEqual([]);

    const after = await prisma.journalEntry.count();
    const again = await moveToMainCurrency(prisma, { apply: true });
    expect(again.applied).toBe(true);
    expect(again.exchangeDifference.isZero()).toBe(true);
    expect(await prisma.journalEntry.count()).toBe(after);
  });

  it("the money keeps its cost from there, and the books stay right", async () => {
    await usdFlow({ partyOpenings: true });
    await forgetWorth();
    await rate("8");
    await moveToMainCurrency(prisma, { apply: true });
    const lyd = await lydAccount();
    await postManualTransaction({ kind: "OWNER_OUT", accountId: lyd.id, amount: "80", rate: "0.1" }); // 10 to the dollar
    const txn = await prisma.accountTransaction.findFirstOrThrow({ where: { accountId: lyd.id }, orderBy: { createdAt: "desc" } });
    expect(txn.fxGainLossMain!.toFixed(2)).toBe("-2.00");
    expect(await openFailures()).toEqual([]);
    expect(await failing()).toEqual([]);
  });

  it("gives rows from before the first rate that rate, and names them", async () => {
    await usdFlow({ partyOpenings: true });
    const category = await createExpenseCategory({ name: "إيجار" });
    const x = await createExpense({ categoryId: category.id, accountId: (await lydAccount()).id, amount: "700" });
    const first = await prisma.currencyRate.findFirstOrThrow({ where: { currency: "LYD" }, orderBy: { effectiveFrom: "asc" } });
    await prisma.$executeRaw`UPDATE "Expense" SET "rateToMain" = NULL, "amountMain" = NULL, "date" = '1999-01-01', "createdAt" = '1999-01-01' WHERE "id" = ${x.id}`;

    const report = await moveToMainCurrency(prisma, { apply: true });
    expect(report.applied).toBe(true);
    expect(report.filled).toContainEqual({ table: "Expense", ids: [x.id] });
    const filled = await prisma.expense.findUniqueOrThrow({ where: { id: x.id } });
    expect(filled.rateToMain!.toString()).toBe(first.rateToMain.toString());
    expect(filled.amountMain!.toFixed(2)).toBe(x.amount.times(first.rateToMain).toFixed(2));
  });

  it("saves nothing when a check fails", async () => {
    const setup = await usdFlow({ partyOpenings: true });
    await prisma.$executeRaw`UPDATE "StockLevel" SET "quantity" = "quantity" + 1 WHERE "productId" = ${setup.productId}`;
    await prisma.$executeRaw`UPDATE "Product" SET "costPriceMain" = NULL WHERE "id" = ${setup.productId}`;

    const report = await moveToMainCurrency(prisma, { apply: true });
    expect(report.applied).toBe(false);
    expect(report.checks.filter((c) => !c.ok).map((c) => c.key)).toContain("stock-level");
    expect((await prisma.product.findUniqueOrThrow({ where: { id: setup.productId } })).costPriceMain).toBeNull();
  });

  it("lists parts still priced in dinars and converts none", async () => {
    const p = await makeProduct({ currency: "LYD" });
    const report = await moveToMainCurrency(prisma, { apply: true });
    expect(report.toReprice.map((r) => r.ref)).toContain(p.ref);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).currency).toBe("LYD");
  });

  it("with the journal off sets the cost and posts nothing; a later replay agrees", async () => {
    await setJournalMode("OFF");
    await usdFlow({ partyOpenings: true });
    await forgetWorth();
    await rate("8");
    const report = await moveToMainCurrency(prisma, { apply: true });
    expect(report.applied).toBe(true);
    expect(await prisma.journalEntry.count()).toBe(0);

    const replay = await replayJournal(prisma, { apply: true, checks: JOURNAL_CHECKS });
    expect(replay.checks.filter((c) => !c.ok)).toEqual([]);
    expect(replay.applied).toBe(true);
    expect(await prisma.journalEntry.count({ where: { sourceType: "BOOK_WORTH" } })).toBeGreaterThan(0);
  });
});
