import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeThirdParty } from "../helpers/fixtures";
import {
  createAccount,
  createAdvance,
  createAdvanceRepayment,
  createEmployee,
  createExpense,
  createExpenseCategory,
  createLoan,
  createPayslip,
  payExpense,
  paySalary,
  updateExpense,
} from "@/modules/banking/service";

// ---------------------------------------------------------------------------
// Banking documents freeze a USD value beside their base value
// (lib/measure.ts), and an expense payment keeps the amount and rate it
// settled at in columns rather than only in its description.
// ---------------------------------------------------------------------------

const account = (over: Partial<Parameters<typeof createAccount>[0]> = {}) => ({
  name: "حساب",
  type: "CASH" as const,
  currency: "LYD" as const,
  isDefault: false,
  ...over,
});

const usdRate = (rate: string, effectiveFrom = new Date(Date.now() - 3_600_000)) =>
  prisma.exchangeRate.create({ data: { currency: "USD", effectiveFrom, rateToBase: dec(rate) } });

const str = (value: Prisma.Decimal | null) => (value === null ? null : value.toFixed(2));
const today = () => new Date().toISOString().slice(0, 10);

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await usdRate("10");
});

describe("expenses", () => {
  it("an expense freezes its USD value", async () => {
    const acc = await createAccount(account());
    const category = await createExpenseCategory({ name: "كهرباء" });
    const expense = await createExpense({ categoryId: category.id, accountId: acc.id, amount: "500" });
    expect(expense.usdRate?.toString()).toBe("10");
    expect(str(expense.amountMain)).toBe("50.00");
  });

  it("editing an expense re-freezes its rate, base and USD value", async () => {
    const lyd = await createAccount(account());
    const usd = await createAccount(account({ currency: "USD" }));
    const category = await createExpenseCategory({ name: "كهرباء" });
    const expense = await createExpense({ categoryId: category.id, accountId: lyd.id, amount: "500" });
    await usdRate("12.5", new Date());

    const updated = await updateExpense(expense.id, {
      categoryId: category.id,
      accountId: usd.id,
      amount: "1000",
      date: today(),
    });
    expect(updated.currency).toBe("USD");
    expect(updated.exchangeRate.toString()).toBe("12.5");
    expect(str(updated.amountBase)).toBe("12500.00");
    expect(updated.usdRate?.toString()).toBe("12.5");
    expect(str(updated.amountMain)).toBe("1000.00");
  });

  it("paying an expense in its own currency records the settled amount at rate 1", async () => {
    const acc = await createAccount(account({ openingBalance: "1000" }));
    const category = await createExpenseCategory({ name: "كهرباء" });
    const expense = await createExpense({ categoryId: category.id, accountId: acc.id, amount: "500" });
    const paid = await payExpense(expense.id, { amount: "200" });

    const cash = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: paid.cashTxnId } });
    expect(str(cash.settledAmount)).toBe("200.00");
    expect(cash.settledRate?.toString()).toBe("1");
  });

  it("paying an expense across currencies records the settled amount and rate", async () => {
    const usd = await createAccount(account({ currency: "USD" }));
    const lyd = await createAccount(account({ openingBalance: "5000" }));
    const category = await createExpenseCategory({ name: "شحن" });
    const expense = await createExpense({ categoryId: category.id, accountId: usd.id, amount: "100" });
    const paid = await payExpense(expense.id, { amount: "100", accountId: lyd.id, rate: "11" });

    const cash = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: paid.cashTxnId } });
    expect(str(cash.amountDelta)).toBe("-1100.00");
    expect(str(cash.settledAmount)).toBe("100.00");
    expect(cash.settledRate?.toString()).toBe("11");
    expect(cash.description).toBe("100 USD @ 11");
  });
});

describe("payroll and loans", () => {
  it("freeze their USD value", async () => {
    const acc = await createAccount(account({ openingBalance: "10000" }));
    const employee = await createEmployee({
      name: "موظف",
      baseSalary: "2000",
      currency: "LYD",
      status: "ACTIVE",
    });

    const advance = await createAdvance({ employeeId: employee.id, amount: "300", accountId: acc.id });
    const repayment = await createAdvanceRepayment({
      employeeId: employee.id,
      amount: "100",
      accountId: acc.id,
    });
    const payslip = await createPayslip({ employeeId: employee.id, period: "2026-11" });
    await paySalary(payslip.id, { amount: "1500", accountId: acc.id });
    const payment = await prisma.salaryPayment.findFirstOrThrow({ where: { payslipId: payslip.id } });
    const party = await makeThirdParty();
    const loan = await createLoan({
      counterpartyId: party.id,
      direction: "RECEIVABLE",
      currency: "LYD",
      principal: "1000",
      accountId: acc.id,
    });

    const saved = {
      advance: await prisma.salaryAdvance.findUniqueOrThrow({ where: { id: advance.id } }),
      repayment: await prisma.advanceRepayment.findUniqueOrThrow({ where: { id: repayment.id } }),
      payslip: await prisma.payslip.findUniqueOrThrow({ where: { id: payslip.id } }),
      loan: await prisma.loan.findUniqueOrThrow({ where: { id: loan.id } }),
    };
    expect(str(saved.advance.amountMain)).toBe("30.00");
    expect(str(saved.repayment.amountMain)).toBe("10.00");
    expect(str(saved.payslip.grossSalaryMain)).toBe("200.00");
    expect(str(payment.amountMain)).toBe("150.00");
    expect(str(saved.loan.principalMain)).toBe("100.00");
    for (const row of [saved.advance, saved.repayment, saved.payslip, payment, saved.loan]) {
      expect(row.usdRate?.toString()).toBe("10");
    }
  });
});
