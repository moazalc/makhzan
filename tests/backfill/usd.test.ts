import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { usdFlow } from "../helpers/reconcile-flow";
import { createAccount, createExpense, createExpenseCategory, payExpense } from "@/modules/banking/service";
import { backfillMain } from "@/lib/backfill/usd";

// ---------------------------------------------------------------------------
// The USD backfill gives rows written before measurement existed exactly what
// the forward writes would have frozen, touches nothing already set, and
// commits only when the USD checks pass on its own result.
// ---------------------------------------------------------------------------

/** Every new column, per table, as text — what a test compares before and after. */
const COLUMNS: Record<string, string[]> = {
  AccountTransaction: ["usdRate", "amountDeltaMain", "settledAmount", "settledRate"],
  CreditEntry: ["usdRate", "amountDeltaMain"],
  PaymentAllocation: ["usdRate", "amountMain", "fxGainLossMain"],
  Invoice: ["subtotalMain", "taxTotalMain", "totalMain", "paidAmountMain", "refundedAmountMain", "lateDiscountMain"],
  InvoiceDiscount: ["usdRate", "amountMain"],
  LandedCostLine: ["usdRate", "amountMain"],
  LandedCostPayment: ["usdRate", "amountMain"],
  PartySettlement: ["usdRate", "fxDifferenceMain"],
  Expense: ["usdRate", "amountMain"],
  SalaryAdvance: ["usdRate", "amountMain"],
  AdvanceRepayment: ["usdRate", "amountMain"],
  Payslip: ["usdRate", "grossSalaryMain"],
  SalaryPayment: ["usdRate", "amountMain"],
  Loan: ["usdRate", "principalMain"],
};

async function snapshot() {
  const out: Record<string, unknown[]> = {};
  for (const [table, columns] of Object.entries(COLUMNS)) {
    const select = columns.map((c) => `"${c}"::text AS "${c}"`).join(", ");
    out[table] = await prisma.$queryRawUnsafe(`SELECT "id", ${select} FROM "${table}" ORDER BY "id"`);
  }
  return out;
}

/** What production looks like just after the migration: every new column unset. */
async function wipeMain(where = "TRUE") {
  for (const [table, columns] of Object.entries(COLUMNS)) {
    if (table === "Invoice") {
      await prisma.$executeRawUnsafe(
        `UPDATE "Invoice" SET "subtotalMain" = NULL, "taxTotalMain" = NULL, "totalMain" = NULL,
           "paidAmountMain" = 0, "refundedAmountMain" = 0, "lateDiscountMain" = 0 WHERE ${where}`,
      );
      continue;
    }
    const set = columns.map((c) => `"${c}" = NULL`).join(", ");
    await prisma.$executeRawUnsafe(`UPDATE "${table}" SET ${set} WHERE ${where}`);
  }
}

const reportOf = (report: Awaited<ReturnType<typeof backfillMain>>, table: string) =>
  report.tables.find((t) => t.table === table)!;

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("USD backfill", () => {
  it("reproduces what the forward writes froze", async () => {
    await usdFlow({ typedRates: false });
    const before = await snapshot();
    await wipeMain();

    const report = await backfillMain(prisma, { apply: true });
    expect(report.applied).toBe(true);
    expect(report.checks.every((c) => c.ok)).toBe(true);
    expect(report.expenseRatesUnparsed).toEqual([]);
    expect(await snapshot()).toEqual(before);
  });

  it("a dry run changes nothing and reports what apply would do", async () => {
    await usdFlow();
    await wipeMain();

    const report = await backfillMain(prisma, { apply: false });
    expect(report.applied).toBe(false);
    expect(report.checks.every((c) => c.ok)).toBe(true);
    expect(reportOf(report, "AccountTransaction").filled).toBeGreaterThan(0);
    expect(await prisma.accountTransaction.count({ where: { usdRate: { not: null } } })).toBe(0);
  });

  it("running it twice is the same as once", async () => {
    await usdFlow();
    await wipeMain();
    await backfillMain(prisma, { apply: true });
    const once = await snapshot();

    const again = await backfillMain(prisma, { apply: true });
    expect(again.tables.map((t) => [t.table, t.candidates])).toEqual(
      again.tables.map((t) => [t.table, t.noRate]),
    );
    expect(await snapshot()).toEqual(once);
  });

  it("never overwrites a value already written", async () => {
    await usdFlow();
    const [wiped, wrong] = await prisma.accountTransaction.findMany({ take: 2, orderBy: { id: "asc" } });
    await prisma.$executeRaw`UPDATE "AccountTransaction" SET "usdRate" = NULL, "amountDeltaMain" = NULL WHERE id = ${wiped!.id}`;
    await prisma.$executeRaw`UPDATE "AccountTransaction" SET "amountDeltaMain" = "amountDeltaMain" + 1 WHERE id = ${wrong!.id}`;

    const report = await backfillMain(prisma, { apply: true });
    expect(reportOf(report, "AccountTransaction")).toMatchObject({ candidates: 1, filled: 1 });
    // The wrong row was left alone, so the checks fail and nothing commits.
    const measure = report.checks.find((c) => c.key === "usd-measure")!;
    expect(measure.failures).toEqual([expect.objectContaining({ id: wrong!.id, column: "amountDeltaMain" })]);
    expect(report.applied).toBe(false);
    const after = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: wiped!.id } });
    expect(after.usdRate).toBeNull();
  });

  it("uses a rate backdated before the record", async () => {
    await prisma.exchangeRate.create({
      data: { currency: "USD", effectiveFrom: new Date(Date.now() - 3_600_000), rateToBase: dec(10) },
    });
    const acc = await createAccount({
      name: "دينار",
      type: "CASH",
      currency: "LYD",
      isDefault: false,
      openingBalance: "1200",
    });
    const row = await prisma.accountTransaction.findFirstOrThrow({ where: { accountId: acc.id } });
    expect(row.usdRate?.toString()).toBe("10");
    // Entered afterwards, effective a minute before the movement.
    await prisma.exchangeRate.create({
      data: { currency: "USD", effectiveFrom: new Date(row.createdAt.getTime() - 60_000), rateToBase: dec(12) },
    });
    await wipeMain();

    expect((await backfillMain(prisma, { apply: true })).applied).toBe(true);
    const after = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.usdRate?.toString()).toBe("12");
    expect(after.amountDeltaMain?.toFixed(2)).toBe("100.00");
  });

  it("ignores bank rates: rows measure at the cash rate", async () => {
    await prisma.exchangeRate.create({
      data: { currency: "USD", effectiveFrom: new Date(Date.now() - 3_600_000), rateToBase: dec(10) },
    });
    const acc = await createAccount({
      name: "دينار",
      type: "CASH",
      currency: "LYD",
      isDefault: false,
      openingBalance: "1200",
    });
    const row = await prisma.accountTransaction.findFirstOrThrow({ where: { accountId: acc.id } });
    // A bank rate effective a minute before the movement: newer, but never a measuring rate.
    await prisma.exchangeRate.create({
      data: {
        currency: "USD",
        type: "BANK",
        effectiveFrom: new Date(row.createdAt.getTime() - 60_000),
        rateToBase: dec(12),
      },
    });
    await wipeMain();

    expect((await backfillMain(prisma, { apply: true })).applied).toBe(true);
    const after = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.usdRate?.toString()).toBe("10");
    expect(after.amountDeltaMain?.toFixed(2)).toBe("120.00");
  });

  it("reads expense payment rates back from the description", async () => {
    const usd = await createAccount({ name: "USD", type: "CURRENT", currency: "USD", isDefault: false });
    const lyd = await createAccount({
      name: "دينار",
      type: "CASH",
      currency: "LYD",
      isDefault: false,
      openingBalance: "5000",
    });
    const category = await createExpenseCategory({ name: "شحن" });
    const first = await createExpense({ categoryId: category.id, accountId: usd.id, amount: "100" });
    const second = await createExpense({ categoryId: category.id, accountId: usd.id, amount: "50" });
    const parsed = await payExpense(first.id, { amount: "100", accountId: lyd.id, rate: "11" });
    const noted = await payExpense(second.id, { amount: "50", accountId: lyd.id, rate: "11", note: "دفع نقدي" });
    await wipeMain();

    const report = await backfillMain(prisma, { apply: true });
    expect(report.applied).toBe(true);
    const a = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: parsed.cashTxnId } });
    expect(a.settledAmount?.toFixed(2)).toBe("100.00");
    expect(a.settledRate?.toString()).toBe("11");
    expect(report.expenseRatesUnparsed).toEqual([{ id: noted.cashTxnId, description: "دفع نقدي" }]);
    const b = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: noted.cashTxnId } });
    expect(b.settledRate).toBeNull();
  });

  it("counts rows from before any USD rate rather than guessing", async () => {
    await prisma.exchangeRate.deleteMany();
    await createAccount({ name: "دينار", type: "CASH", currency: "LYD", isDefault: false, openingBalance: "500" });
    await wipeMain();

    const report = await backfillMain(prisma, { apply: true });
    expect(reportOf(report, "AccountTransaction")).toMatchObject({ candidates: 1, filled: 0, noRate: 1 });
    expect(report.checks.every((c) => c.ok)).toBe(true);
    expect(await prisma.accountTransaction.count({ where: { usdRate: { not: null } } })).toBe(0);
  });
});
