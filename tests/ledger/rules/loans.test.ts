import { perMain } from "../../helpers/rates";
import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { expectBalanced, lineOn, summary } from "../../helpers/ledger";
import { giveLoan, repayLoan, type LoanFacts, type LoanRepaymentFacts } from "@/lib/ledger/rules/loans";

const D = (v: string | number) => new Prisma.Decimal(v);
const date = new Date("2026-12-05T10:00:00Z");
const missing = expect.objectContaining({ code: "MISSING_USD" });
const invalid = expect.objectContaining({ code: "INVALID_FACTS" });

const lent: LoanFacts = {
  loanId: "l1", date, counterpartyId: "p1", direction: "RECEIVABLE",
  currency: "LYD", principal: D(7000), principalMain: D(1000), rateToMain: perMain(7),
  bankAccountId: "b1",
};
const borrowed: LoanFacts = { ...lent, direction: "PAYABLE" };
const repayment: LoanRepaymentFacts = {
  creditEntryId: "c1", date, loan: lent, amount: D(3500), repaidBefore: D(0),
  cash: { bankAccountId: "b1", currency: "LYD", amount: D(3500), usd: D("486.11"), rateToMain: perMain("7.2") },
};

describe("loans", () => {
  it("lending money", () => {
    const e = giveLoan(lent);
    expectBalanced(e);
    expect([e.sourceType, e.sourceId]).toEqual(["LOAN", "l1"]);
    expect(summary(e)).toEqual(["debit loansGiven 1000.00", "credit cash 1000.00"]);
    const loan = lineOn(e, "loansGiven", "debit")!;
    expect([loan.amount.toFixed(2), loan.currency, loan.counterpartyId]).toEqual(["7000.00", "LYD", "p1"]);
    expect(lineOn(e, "cash", "credit")!.bankAccountId).toBe("b1");
  });

  it("borrowing money", () => {
    const e = giveLoan(borrowed);
    expectBalanced(e);
    expect(summary(e)).toEqual(["debit cash 1000.00", "credit loansTaken 1000.00"]);
  });

  it("an old loan with no cash goes against opening balances", () => {
    const given = giveLoan({ ...lent, bankAccountId: null });
    const taken = giveLoan({ ...borrowed, bankAccountId: null });
    expectBalanced(given);
    expectBalanced(taken);
    expect(summary(given)).toEqual(["debit loansGiven 1000.00", "credit openingBalances 1000.00"]);
    expect(summary(taken)).toEqual(["debit openingBalances 1000.00", "credit loansTaken 1000.00"]);
    expect(lineOn(given, "openingBalances", "credit")!.currency).toBe("USD");
  });

  it("a repayment to us after the rate moved", () => {
    const e = repayLoan(repayment);
    expectBalanced(e);
    expect([e.sourceType, e.sourceId]).toEqual(["LOAN_REPAYMENT", "c1"]);
    expect(summary(e)).toEqual(["debit cash 486.11", "credit loansGiven 500.00", "debit realisedFx 13.89"]);
  });

  it("repaying what we borrowed after the rate moved", () => {
    const e = repayLoan({
      ...repayment, loan: borrowed, cash: { ...repayment.cash!, usd: D("-486.11") },
    });
    expectBalanced(e);
    expect(summary(e)).toEqual(["debit loansTaken 500.00", "credit cash 486.11", "credit realisedFx 13.89"]);
  });

  it("a repayment with no cash is a debt adjustment", () => {
    const e = repayLoan({ ...repayment, cash: null });
    expectBalanced(e);
    expect(summary(e)).toEqual(["debit debtAdjustments 500.00", "credit loansGiven 500.00"]);
    const taken = repayLoan({ ...repayment, loan: borrowed, cash: null });
    expectBalanced(taken);
    expect(summary(taken)).toEqual(["debit loansTaken 500.00", "credit debtAdjustments 500.00"]);
  });

  it("repaying more than is left is refused", () => {
    expect(() => repayLoan({ ...repayment, repaidBefore: D(5000), amount: D("2000.01") })).toThrow(invalid);
  });

  it("a loan with no USD figure is refused", () => {
    expect(() => giveLoan({ ...lent, principalMain: null })).toThrow(missing);
    expect(() => repayLoan({ ...repayment, loan: { ...lent, principalMain: null } })).toThrow(missing);
    expect(() => repayLoan({ ...repayment, cash: { ...repayment.cash!, usd: null } })).toThrow(missing);
  });
});
