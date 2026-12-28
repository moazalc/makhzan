import { perMainOf } from "@/lib/measure";
import { perMain } from "../helpers/rates";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { usdFlow } from "../helpers/reconcile-flow";
import { createAccount, createExpense, createExpenseCategory, payExpense } from "@/modules/banking/service";
import { fillMain } from "@/lib/backfill/usd";
import { MAIN_CHECKS } from "@/lib/reconcile/checks";
import { runChecks } from "@/lib/reconcile/run";

// ---------------------------------------------------------------------------
// The move onto the main currency gives rows written without a value exactly what
// a write would have frozen, and touches nothing already set. The move that runs
// it and commits is in main-currency.test.ts.
// ---------------------------------------------------------------------------

/** Every column it fills, per table, as text: what a test compares before and after. */
const COLUMNS: Record<string, string[]> = {
  Order: ["rateToMain"],
  AccountTransaction: ["rateToMain", "amountDeltaMain", "settledAmount", "settledRate"],
  CreditEntry: ["rateToMain", "amountDeltaMain"],
  PaymentAllocation: ["rateToMain", "amountMain", "fxGainLossMain"],
  Invoice: ["rateToMain", "subtotalMain", "taxTotalMain", "totalMain", "paidAmountMain", "refundedAmountMain", "lateDiscountMain"],
  InvoiceDiscount: ["amountMain"],
  LandedCostLine: ["rateToMain", "amountMain"],
  LandedCostPayment: ["rateToMain", "amountMain"],
  PartySettlement: ["fxDifferenceMain"],
  Expense: ["rateToMain", "amountMain"],
  SalaryAdvance: ["rateToMain", "amountMain"],
  AdvanceRepayment: ["rateToMain", "amountMain"],
  Payslip: ["rateToMain", "grossSalaryMain"],
  SalaryPayment: ["rateToMain", "amountMain"],
  Loan: ["rateToMain", "principalMain"],
};

async function snapshot() {
  const out: Record<string, unknown[]> = {};
  for (const [table, columns] of Object.entries(COLUMNS)) {
    const select = columns.map((c) => `"${c}"::text AS "${c}"`).join(", ");
    out[table] = await prisma.$queryRawUnsafe(`SELECT "id", ${select} FROM "${table}" ORDER BY "id"`);
  }
  return out;
}

/** The dinar figures an old client's payments carry, at 5 to the dollar and 1.36 to the dirham. */
async function writeOldFigures() {
  const dinars = `CASE a."currency"::text WHEN 'USD' THEN 5 WHEN 'AED' THEN 1.36 ELSE 1 END`;
  await prisma.$executeRawUnsafe(
    `UPDATE "AccountTransaction" t SET "exchangeRate" = ${dinars} FROM "BankAccount" a WHERE a."id" = t."accountId"`,
  );
  await prisma.$executeRawUnsafe(`UPDATE "CreditEntry" a SET "exchangeRate" = ${dinars}`);
  await prisma.$executeRawUnsafe(
    `UPDATE "PaymentAllocation" t SET "amountBase" = v.base, "exchangeRate" = v.base / t."amount"
     FROM (SELECT p."id", ROUND(p."amountMain" / c."rateToMain" * c."exchangeRate", 2) AS base
           FROM "PaymentAllocation" p JOIN "AccountTransaction" c ON c."id" = p."cashTxnId") v WHERE v."id" = t."id"`,
  );
  await prisma.$executeRawUnsafe(
    `UPDATE "LandedCostPayment" t SET "amountBase" = v.base, "exchangeRate" = v.base / t."lineAmount"
     FROM (SELECT p."id", ROUND(p."amountMain" / c."rateToMain" * c."exchangeRate", 2) AS base
           FROM "LandedCostPayment" p JOIN "AccountTransaction" c ON c."id" = p."cashTxnId") v WHERE v."id" = t."id"`,
  );
}

/** The database as an old client has it: its dinar figures, and none of the new ones. */
async function wipeMain() {
  await writeOldFigures();
  for (const [table, columns] of Object.entries(COLUMNS)) {
    const set = columns.map((c) => `"${c}" = ${/^(paid|refunded|late)/.test(c) ? "0" : "NULL"}`).join(", ");
    await prisma.$executeRawUnsafe(`UPDATE "${table}" SET ${set}`);
  }
}

const fill = () => prisma.$transaction((tx) => fillMain(tx));
const failures = async () => (await runChecks(prisma, MAIN_CHECKS)).flatMap((c) => c.failures);

const reportOf = (report: Awaited<ReturnType<typeof fill>>, table: string) =>
  report.tables.find((t) => t.table === table)!;

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("filling in main-currency values", () => {
  it("reproduces what the forward writes froze", async () => {
    await usdFlow({ typedRates: false });
    const before = await snapshot();
    await wipeMain();

    const report = await fill();
    expect(report.expenseRatesUnparsed).toEqual([]);
    expect(await snapshot()).toEqual(before);
    expect(await failures()).toEqual([]);
  });

  it("running it twice is the same as once", async () => {
    await usdFlow();
    await wipeMain();
    await fill();
    const once = await snapshot();

    const again = await fill();
    expect(again.tables.flatMap((t) => t.ids)).toEqual([]);
    expect(await snapshot()).toEqual(once);
  });

  it("never overwrites a value already written", async () => {
    await usdFlow();
    const [wiped, wrong] = await prisma.accountTransaction.findMany({ take: 2, orderBy: { id: "asc" } });
    await prisma.$executeRaw`UPDATE "AccountTransaction" SET "rateToMain" = NULL, "amountDeltaMain" = NULL WHERE id = ${wiped!.id}`;
    await prisma.$executeRaw`UPDATE "AccountTransaction" SET "amountDeltaMain" = "amountDeltaMain" + 1 WHERE id = ${wrong!.id}`;

    expect(reportOf(await fill(), "AccountTransaction").ids).toEqual([wiped!.id]);
    // The wrong row was left alone, for the checks to name.
    expect(await failures()).toContainEqual(expect.objectContaining({ id: wrong!.id, column: "amountDeltaMain" }));
  });

  it("uses a rate backdated before the record", async () => {
    await prisma.currencyRate.create({
      data: { currency: "LYD", effectiveFrom: new Date(Date.now() - 3_600_000), rateToMain: perMain(10) },
    });
    const acc = await createAccount({
      name: "دينار",
      type: "CASH",
      currency: "LYD",
      isDefault: false,
      openingBalance: "1200",
    });
    const row = await prisma.accountTransaction.findFirstOrThrow({ where: { accountId: acc.id } });
    expect(perMainOf(row.rateToMain!).toString()).toBe("10");
    // Entered afterwards, effective a minute before the movement.
    await prisma.currencyRate.create({
      data: { currency: "LYD", effectiveFrom: new Date(row.createdAt.getTime() - 60_000), rateToMain: perMain(12) },
    });
    await wipeMain();

    await fill();
    const after = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: row.id } });
    expect(perMainOf(after.rateToMain!).toString()).toBe("12");
    expect(after.amountDeltaMain?.toFixed(2)).toBe("100.00");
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

    const report = await fill();
    const a = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: parsed.cashTxnId } });
    expect(a.settledAmount?.toFixed(2)).toBe("100.00");
    expect(a.settledRate?.toString()).toBe("11");
    expect(report.expenseRatesUnparsed).toEqual([{ id: noted.cashTxnId, description: "دفع نقدي" }]);
    const b = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: noted.cashTxnId } });
    expect(b.settledRate).toBeNull();
  });

  it("counts rows whose currency never had a rate rather than guessing", async () => {
    await createAccount({ name: "دينار", type: "CASH", currency: "LYD", isDefault: false, openingBalance: "500" });
    await wipeMain();
    await prisma.currencyRate.deleteMany();

    const report = await fill();
    expect(reportOf(report, "AccountTransaction")).toMatchObject({ ids: [], noRate: 1 });
    expect(await failures()).toEqual([]);
    expect(await prisma.accountTransaction.count({ where: { rateToMain: { not: null } } })).toBe(0);
  });
});
