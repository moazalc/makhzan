import { perMain } from "../../helpers/rates";
import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { expectBalanced, lineOn, summary } from "../../helpers/ledger";
import { oldExpenseCredit, oldSalaryCash } from "@/lib/ledger/rules/old";

const D = (v: string | number) => new Prisma.Decimal(v);
const date = new Date("2026-03-05T10:00:00Z");

describe("old rows", () => {
  const salary = {
    cashTxnId: "t1", date, bankAccountId: "b1", currency: "LYD" as const,
    amountDelta: D(-700), rateToMain: perMain(7), amountDeltaMain: D(-100),
  };

  it("an old salary cash row is a salary expense", () => {
    const e = oldSalaryCash(salary);
    expectBalanced(e);
    expect([e.sourceType, e.sourceId]).toEqual(["OLD_SALARY_CASH", "t1"]);
    expect(summary(e)).toEqual(["debit salaries 100.00", "credit cash 100.00"]);
    const cash = lineOn(e, "cash", "credit")!;
    expect([cash.amount.toFixed(2), cash.currency, cash.rate.toString(), cash.bankAccountId]).toEqual(["700.00", "LYD", "7", "b1"]);
  });

  it("an old salary cash row with no USD figure is refused", () => {
    expect(() => oldSalaryCash({ ...salary, amountDeltaMain: null })).toThrow(expect.objectContaining({ code: "MISSING_USD" }));
  });

  const credit = {
    creditEntryId: "c1", date, categoryId: "cat1" as string | null, currency: "LYD" as const,
    rateToMain: perMain(7),
    move: { counterpartyId: "v1", isVendor: true, direction: "PAYABLE" as const, amountDelta: D(700) },
  };

  it("an old expense on credit books its category against the vendor", () => {
    const e = oldExpenseCredit(credit);
    expectBalanced(e);
    expect([e.sourceType, e.sourceId]).toEqual(["OLD_EXPENSE_CREDIT", "c1"]);
    expect(summary(e)).toEqual(["credit payables 100.00", "debit expense 100.00"]);
    expect(lineOn(e, "payables", "credit")!.counterpartyId).toBe("v1");
  });

  it("an old expense on credit with no category is a debt adjustment", () => {
    const e = oldExpenseCredit({ ...credit, categoryId: null });
    expect(summary(e)).toEqual(["credit payables 100.00", "debit debtAdjustments 100.00"]);
  });
});
