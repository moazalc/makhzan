import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { setJournalMode } from "../helpers/ledger";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { activeFor, openFailures } from "./live/helpers";
import { systemAccountId } from "@/lib/ledger/accounts";
import { periodOf, postJournal } from "@/lib/ledger/post";
import { reverseJournal } from "@/lib/ledger/reverse";
import { isPeriodClosed } from "@/lib/ledger/shadow";
import { firstDayDate, nextPeriod, periodStart, prevPeriod } from "@/lib/ledger/periods";
import {
  createAccount,
  createExpense,
  createExpenseCategory,
  deleteExpense,
  updateExpense,
} from "@/modules/banking/service";
import { createLandedCost, giveDiscount, updateLandedCost } from "@/modules/invoices/service";
import { usdFlow } from "../helpers/reconcile-flow";
import { correctExchangeRate } from "@/modules/money/service";

// Books 3c, Decisions 6 and 7. An undo, a rate correction or a late discount
// whose own date falls in a closed month lands on the first open day instead;
// a new document dated in a closed month is still refused.

const TZ = "Africa/Tripoli";

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await setJournalMode("SHADOW");
});

const close = (period: string) =>
  prisma.accountingPeriod.upsert({
    where: { period },
    create: { period, closedAt: new Date() },
    update: { closedAt: new Date() },
  });

describe("dates out of closed months", () => {
  it("an undo moves to the first open day, a new post is refused", async () => {
    const acc = await createAccount({ name: "صندوق", type: "CASH", currency: "LYD", isDefault: false, openingBalance: "10000" });
    const cat = await createExpenseCategory({ name: "إيجار" });
    // deleteExpense refuses an expense with payments, so the one undone is unpaid.
    const x = await createExpense({ categoryId: cat.id, accountId: acc.id, amount: "700", date: "2026-03-10T10:00:00Z" });
    const original = await activeFor("EXPENSE", x.id);
    await close("2026-03");

    await deleteExpense(x.id);
    const reversal = await prisma.journalEntry.findFirstOrThrow({ where: { reversesId: original } });
    // Dated the 1st at UTC midnight, the app's date-only convention, so it reads 1 April.
    expect(reversal.date.toISOString()).toBe("2026-04-01T00:00:00.000Z");
    expect(periodOf(reversal.date, TZ)).toBe("2026-04");
    expect(reversal.period).toBe("2026-04");

    const before = await prisma.expense.count();
    let caught: unknown;
    try {
      await createExpense({ categoryId: cat.id, accountId: acc.id, amount: "100", date: "2026-03-15T10:00:00Z" });
    } catch (e) {
      caught = e;
    }
    expect(isPeriodClosed(caught)).toBe(true);
    expect(await prisma.expense.count()).toBe(before);
  });

  it("a rate correction reposts on the first open day", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 500 }]);
    const inv = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    const before = await activeFor("INVOICE", inv.id);
    const closed = periodOf(inv.date, TZ);
    await close(closed);
    const openDay = firstDayDate(nextPeriod(closed), TZ).getTime();

    await correctExchangeRate({ id: inv.usdRateId!, rateToBase: "4", note: "typo" });

    const after = await activeFor("INVOICE", inv.id);
    expect(after).not.toBe(before);
    const reposted = await prisma.journalEntry.findUniqueOrThrow({ where: { id: after } });
    const reversal = await prisma.journalEntry.findFirstOrThrow({ where: { reversesId: before } });
    expect(reposted.date.getTime()).toBe(openDay);
    expect(reversal.date.getTime()).toBe(openDay);
    expect(await openFailures()).toEqual([]);
  });

  it("a late discount posts in the first open month", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 500 }]);
    const inv = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    const closed = periodOf(inv.date, TZ);
    await close(closed);

    await giveDiscount({ invoiceId: inv.id, amount: "50", date: inv.date.toISOString() });

    const discount = await prisma.invoiceDiscount.findFirstOrThrow();
    const entry = await prisma.journalEntry.findUniqueOrThrow({ where: { id: await activeFor("INVOICE_DISCOUNT", discount.id) } });
    expect(entry.date.getTime()).toBe(firstDayDate(nextPeriod(closed), TZ).getTime());
    expect(await openFailures()).toEqual([]);
  });
});

describe("months before the latest closed one are closed", () => {
  it("a document dated before the first journal month is refused once a later month is closed", async () => {
    const acc = await createAccount({ name: "صندوق", type: "CASH", currency: "LYD", isDefault: false, openingBalance: "10000" });
    const cat = await createExpenseCategory({ name: "إيجار" });
    await createExpense({ categoryId: cat.id, accountId: acc.id, amount: "700", date: "2026-03-10T10:00:00Z" });
    await close("2026-03");

    const expenses = await prisma.expense.count();
    const entries = await prisma.journalEntry.count();
    let caught: unknown;
    try {
      // A typo year: 2025-11 has no AccountingPeriod row, but it is before the closed March.
      await createExpense({ categoryId: cat.id, accountId: acc.id, amount: "100", date: "2025-11-10T10:00:00Z" });
    } catch (e) {
      caught = e;
    }
    expect(isPeriodClosed(caught)).toBe(true);
    expect(await prisma.expense.count()).toBe(expenses);
    expect(await prisma.journalEntry.count()).toBe(entries);
  });
});

describe("editing a date into a closed month", () => {
  const now = () => new Date();
  /** The 10th of the month before the current business month: in a month the test closes. */
  const lastMonthDay = () => new Date(periodStart(prevPeriod(periodOf(now(), TZ)), TZ).getTime() + 10 * 86_400_000);

  async function expense() {
    const acc = await createAccount({ name: "صندوق", type: "CASH", currency: "LYD", isDefault: false, openingBalance: "10000" });
    const cat = await createExpenseCategory({ name: "إيجار" });
    return { acc, cat };
  }

  it("updateExpense refuses a new date in a closed month and writes nothing", async () => {
    const { acc, cat } = await expense();
    const x = await createExpense({ categoryId: cat.id, accountId: acc.id, amount: "700" });
    await close(prevPeriod(periodOf(now(), TZ)));
    const entries = await prisma.journalEntry.count();

    let caught: unknown;
    try {
      await updateExpense(x.id, { categoryId: cat.id, accountId: acc.id, amount: "800", date: lastMonthDay().toISOString() });
    } catch (e) {
      caught = e;
    }
    expect(isPeriodClosed(caught)).toBe(true);
    const row = await prisma.expense.findUniqueOrThrow({ where: { id: x.id } });
    expect(row.date.getTime()).toBe(x.date.getTime());
    expect(row.amount.toFixed(2)).toBe("700.00");
    expect(await prisma.journalEntry.count()).toBe(entries);
  });

  it("editing an expense already in a closed month, keeping its date, corrects in the first open month", async () => {
    const { acc, cat } = await expense();
    const date = lastMonthDay().toISOString();
    const x = await createExpense({ categoryId: cat.id, accountId: acc.id, amount: "700", date });
    const original = await activeFor("EXPENSE", x.id);
    const closed = prevPeriod(periodOf(now(), TZ));
    await close(closed);

    await updateExpense(x.id, { categoryId: cat.id, accountId: acc.id, amount: "800", date });

    const reversal = await prisma.journalEntry.findFirstOrThrow({ where: { reversesId: original } });
    const reposted = await prisma.journalEntry.findUniqueOrThrow({ where: { id: await activeFor("EXPENSE", x.id) } });
    expect(reversal.period).toBe(nextPeriod(closed));
    expect(reposted.period).toBe(nextPeriod(closed));
    expect(await openFailures()).toEqual([]);
  });

  it("updateLandedCost refuses a new date in a closed month and writes nothing", async () => {
    await usdFlow();
    const bill = await prisma.invoice.findFirstOrThrow({ where: { direction: "PURCHASE", status: "VALIDATED", vendorRef: "V-2" } });
    const cat = await prisma.expenseCategory.findFirstOrThrow();
    const lines = [{ label: "Storage", categoryId: cat.id, amount: "500", currency: "LYD" as const, exchangeRate: "1" }];
    const lc = await createLandedCost({ invoiceId: bill.id, lines });
    await close(prevPeriod(periodOf(now(), TZ)));
    const entries = await prisma.journalEntry.count();

    let caught: unknown;
    try {
      await updateLandedCost(lc.id, { invoiceId: bill.id, date: lastMonthDay().toISOString(), lines: [{ ...lines[0], amount: "900" }] });
    } catch (e) {
      caught = e;
    }
    expect(isPeriodClosed(caught)).toBe(true);
    const row = await prisma.landedCost.findUniqueOrThrow({ where: { id: lc.id } });
    expect(row.date.getTime()).toBe(lc.date.getTime());
    expect(row.total.toFixed(2)).toBe(lc.total.toFixed(2));
    expect(await prisma.journalEntry.count()).toBe(entries);
  });
});

describe("zero amounts only for revaluation", () => {
  it("zero amounts only for revaluation", async () => {
    const receivables = await systemAccountId(prisma, "receivables");
    const fx = await systemAccountId(prisma, "unrealisedFx");
    const entry = (kind: "AUTO" | "REVALUATION") => ({
      date: new Date("2026-12-05T10:00:00Z"),
      kind,
      lines: [
        { accountId: receivables, debitUsd: "10", amount: "0", currency: "LYD" as const, rate: "5" },
        { accountId: fx, creditUsd: "10", amount: "10", currency: "USD" as const, rate: "1" },
      ],
    });

    await expect(prisma.$transaction((tx) => postJournal(tx, entry("AUTO")))).rejects.toMatchObject({ code: "INVALID_LINE" });

    const posted = await prisma.$transaction((tx) => postJournal(tx, entry("REVALUATION")));
    const zero = await prisma.journalLine.findFirstOrThrow({ where: { entryId: posted.id, accountId: receivables } });
    expect(zero.amount.isZero()).toBe(true);

    const reversal = await prisma.$transaction((tx) =>
      reverseJournal(tx, { entryId: posted.id, date: new Date("2026-12-06T10:00:00Z"), reason: "test" }),
    );
    expect(await prisma.journalLine.count({ where: { entryId: reversal.id } })).toBe(2);
  });
});
