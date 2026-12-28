import { perMain } from "../../helpers/rates";
import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { expectBalanced, lineOn, summary } from "../../helpers/ledger";
import { payExpense, recordExpense, type ExpenseFacts, type ExpensePaymentFacts } from "@/lib/ledger/rules/expenses";

const D = (v: string | number) => new Prisma.Decimal(v);
const date = new Date("2026-12-05T10:00:00Z");

const expense: ExpenseFacts = {
  expenseId: "e1", date, categoryId: "cat1",
  amount: D(700), currency: "LYD", rateToMain: perMain(7), amountMain: D(100),
};
const payment: ExpensePaymentFacts = {
  cashTxnId: "t1", date, expense,
  settledAmount: D(300), settledBefore: D(0),
  bankAccountId: "b1", accountCurrency: "LYD",
  cashAmount: D(-300), cashRateToMain: perMain("7.2"), cashMain: D("-41.67"),
};

describe("expenses", () => {
  it("recording an expense books it to its category", () => {
    const e = recordExpense(expense);
    expectBalanced(e);
    expect([e.sourceType, e.sourceId]).toEqual(["EXPENSE", "e1"]);
    expect(summary(e)).toEqual(["debit expense 100.00", "credit expensesToPay 100.00"]);
    expect(lineOn(e, "expense", "debit")!.account).toEqual({ expense: "cat1" });
    expect(lineOn(e, "expense", "debit")!.currency).toBe("USD");
    const owed = lineOn(e, "expensesToPay", "credit")!;
    expect([owed.amount.toFixed(2), owed.currency, owed.rate.toString()]).toEqual(["700.00", "LYD", "7"]);
  });

  it("two part payments clear exactly what was booked", () => {
    const first = payExpense(payment);
    const second = payExpense({
      ...payment, cashTxnId: "t2",
      settledAmount: D(400), settledBefore: D(300), cashAmount: D(-400), cashMain: D("-55.56"),
    });
    expectBalanced(first);
    expectBalanced(second);
    expect([first.sourceType, first.sourceId]).toEqual(["EXPENSE_PAYMENT", "t1"]);
    expect(summary(first)).toEqual(["debit expensesToPay 42.86", "credit cash 41.67", "credit realisedFx 1.19"]);
    expect(summary(second)).toEqual(["debit expensesToPay 57.14", "credit cash 55.56", "credit realisedFx 1.58"]);
    expect(lineOn(first, "cash", "credit")!.bankAccountId).toBe("b1");
  });

  it("a USD expense paid in dinars books the rate gap", () => {
    const e = payExpense({
      ...payment,
      expense: { amount: D(100), currency: "USD", rateToMain: D(1), amountMain: D(100) },
      settledAmount: D(100), cashAmount: D(-720), cashRateToMain: perMain(7), cashMain: D("-102.86"),
    });
    expectBalanced(e);
    expect(summary(e)).toEqual(["debit expensesToPay 100.00", "credit cash 102.86", "debit realisedFx 2.86"]);
    const cash = lineOn(e, "cash", "credit")!;
    expect([cash.amount.toFixed(2), cash.currency]).toEqual(["720.00", "LYD"]);
  });

  it("an expense with no USD figure is refused", () => {
    const missing = expect.objectContaining({ code: "MISSING_USD" });
    expect(() => recordExpense({ ...expense, amountMain: null })).toThrow(missing);
    expect(() => payExpense({ ...payment, expense: { ...expense, amountMain: null } })).toThrow(missing);
  });

  it("a payment that never stored what it settled is refused", () => {
    expect(() => payExpense({ ...payment, settledAmount: null })).toThrow(
      expect.objectContaining({ code: "MISSING_USD" }),
    );
  });

  it("a payment that brings money in is refused", () => {
    expect(() => payExpense({ ...payment, cashAmount: D(300), cashMain: D("41.67") })).toThrow(
      expect.objectContaining({ code: "INVALID_FACTS" }),
    );
  });
});
