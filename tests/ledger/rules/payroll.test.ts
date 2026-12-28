import { perMain } from "../../helpers/rates";
import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { expectBalanced, lineOn, summary } from "../../helpers/ledger";
import {
  giveAdvance,
  issuePayslip,
  paySalary,
  payslipDate,
  repayAdvance,
  type AdvanceFacts,
  type PayslipFacts,
  type SalaryPaymentFacts,
} from "@/lib/ledger/rules/payroll";

const D = (v: string | number) => new Prisma.Decimal(v);
const date = new Date("2026-08-05T10:00:00Z");
const missing = expect.objectContaining({ code: "MISSING_USD" });
const invalid = expect.objectContaining({ code: "INVALID_FACTS" });

const payslip: PayslipFacts = {
  payslipId: "ps1", employeeId: "em1", period: "2026-07",
  createdAt: new Date("2026-07-28T09:00:00Z"), createdPeriod: "2026-07",
  currency: "LYD", rateToMain: perMain(7), gross: D(2100), grossMain: D(300),
};
const payment: SalaryPaymentFacts = {
  paymentId: "sp1", date, employeeId: "em1", payslip, settledBefore: D(0),
  currency: "LYD", rateToMain: perMain("7.2"),
  amount: D(1400), amountMain: D("194.44"), bankAccountId: "b1", advanceDeduction: D(700),
};
const advance: AdvanceFacts = {
  id: "sa1", date, employeeId: "em1", bankAccountId: "b1",
  currency: "LYD", rateToMain: perMain(7), amount: D(700), amountMain: D(100),
};

describe("payslip date", () => {
  it("a late payslip is dated in its own month", () => {
    const d = payslipDate({ period: "2026-07", createdAt: new Date("2026-08-02T08:00:00Z"), createdPeriod: "2026-08" });
    expect(d.toISOString()).toBe("2026-07-31T12:00:00.000Z");
  });

  it("an early payslip is dated on the first of its month", () => {
    const d = payslipDate({ period: "2026-07", createdAt: new Date("2026-06-28T08:00:00Z"), createdPeriod: "2026-06" });
    expect(d.toISOString()).toBe("2026-07-01T12:00:00.000Z");
  });

  it("a payslip created in its month keeps its own date", () => {
    expect(payslipDate(payslip)).toEqual(payslip.createdAt);
  });
});

describe("salaries", () => {
  it("issuing a payslip books the gross salary", () => {
    const e = issuePayslip(payslip);
    expectBalanced(e);
    expect([e.sourceType, e.sourceId]).toEqual(["PAYSLIP", "ps1"]);
    expect(summary(e)).toEqual(["debit salaries 300.00", "credit salariesToPay 300.00"]);
    const owed = lineOn(e, "salariesToPay", "credit")!;
    expect([owed.amount.toFixed(2), owed.currency, owed.employeeId]).toEqual(["2100.00", "LYD", "em1"]);
  });

  it("a payment with an advance deduction", () => {
    const e = paySalary(payment);
    expectBalanced(e);
    expect([e.sourceType, e.sourceId]).toEqual(["SALARY_PAYMENT", "sp1"]);
    expect(summary(e)).toEqual([
      "debit salariesToPay 300.00",
      "credit cash 194.44",
      "credit salaryAdvances 97.22",
      "credit realisedFx 8.34",
    ]);
    expect(lineOn(e, "salariesToPay", "debit")!.employeeId).toBe("em1");
    expect(lineOn(e, "cash", "credit")!.bankAccountId).toBe("b1");
    const adv = lineOn(e, "salaryAdvances", "credit")!;
    expect([adv.amount.toFixed(2), adv.currency, adv.employeeId]).toEqual(["700.00", "LYD", "em1"]);
  });

  it("a deduction-only payment moves no cash", () => {
    const e = paySalary({ ...payment, amount: D(0), amountMain: D(0), bankAccountId: null });
    expectBalanced(e);
    expect(summary(e)).toEqual([
      "debit salariesToPay 100.00",
      "credit salaryAdvances 97.22",
      "credit realisedFx 2.78",
    ]);
  });

  it("cash with no account is refused", () => {
    expect(() => paySalary({ ...payment, bankAccountId: null })).toThrow(invalid);
  });
});

describe("advances", () => {
  it("an advance and its repayment", () => {
    const given = giveAdvance(advance);
    expectBalanced(given);
    expect([given.sourceType, given.sourceId]).toEqual(["SALARY_ADVANCE", "sa1"]);
    expect(summary(given)).toEqual(["debit salaryAdvances 100.00", "credit cash 100.00"]);
    expect(lineOn(given, "salaryAdvances", "debit")!.employeeId).toBe("em1");

    const back = repayAdvance({ ...advance, id: "ar1", rateToMain: perMain("7.2"), amountMain: D("97.22") });
    expectBalanced(back);
    expect([back.sourceType, back.sourceId]).toEqual(["ADVANCE_REPAYMENT", "ar1"]);
    expect(summary(back)).toEqual(["debit cash 97.22", "credit salaryAdvances 97.22"]);
  });

  it("payroll rows with no USD figure are refused", () => {
    expect(() => issuePayslip({ ...payslip, grossMain: null })).toThrow(missing);
    expect(() => paySalary({ ...payment, payslip: { ...payslip, grossMain: null } })).toThrow(missing);
    expect(() => paySalary({ ...payment, amountMain: null })).toThrow(missing);
    expect(() => giveAdvance({ ...advance, amountMain: null })).toThrow(missing);
  });
});
