import { perMainOf } from "@/lib/measure";
import { perMain } from "../../helpers/rates";
import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../../helpers/db";
import { asSuperAdmin } from "../../helpers/auth";
import { makeThirdParty } from "../../helpers/fixtures";
import { expectBalanced, summary } from "../../helpers/ledger";
import { loaderFor } from "@/lib/ledger/load";
import { firstRate, loadCtx } from "@/lib/ledger/load/fill";
import { keepCents } from "@/lib/ledger/rules/lines";
import type { Loaded, SourceType } from "@/lib/ledger/source";
import {
  createAccount,
  createAdvance,
  createEmployee,
  createExpense,
  createExpenseCategory,
  createLoan,
  createPayslip,
  createTransfer,
  payExpense,
  paySalary,
  postCreditEntry,
  postTransaction,
  repayLoan,
} from "@/modules/banking/service";
import { postManualTransaction, postPartyOpeningBalance, reverseCreditEntry, reverseManualTransaction } from "@/modules/banking/manual";
import { createPartySettlement } from "@/modules/banking/settlements";

// The seeded USD cash rate is 5 (tests/helpers/db.ts), so 700 LYD = 140.00 USD.

const D = (v: string | number) => new Prisma.Decimal(v);

async function load(type: SourceType, id: string): Promise<Loaded> {
  const loader = loaderFor(type);
  if (!loader) throw new Error(`no loader for ${type}`);
  const out = await prisma.$transaction((tx) => loader(tx, id, loadCtx(tx)));
  expectBalanced({ ...out.entry, lines: keepCents(out.entry.lines) });
  return out;
}

const lyd = () => createAccount({ name: "صندوق", type: "CASH", currency: "LYD", isDefault: false, openingBalance: "100000" });

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("money loaders", () => {
  it("an expense", async () => {
    const acc = await lyd();
    const cat = await createExpenseCategory({ name: "إيجار" });
    const x = await createExpense({ categoryId: cat.id, accountId: acc.id, amount: "700" });
    const { entry } = await load("EXPENSE", x.id);
    expect([entry.sourceType, entry.sourceId]).toEqual(["EXPENSE", x.id]);
    expect(summary(entry)).toEqual(["debit expense 140.00", "credit expensesToPay 140.00"]);
  });

  it("the second part payment clears the rest of what was booked", async () => {
    const acc = await lyd();
    const cat = await createExpenseCategory({ name: "إيجار" });
    const x = await createExpense({ categoryId: cat.id, accountId: acc.id, amount: "700" });
    await payExpense(x.id, { amount: "300", accountId: acc.id });
    await payExpense(x.id, { amount: "400", accountId: acc.id });
    const pays = await prisma.accountTransaction.findMany({ where: { type: "EXPENSE" }, orderBy: { createdAt: "asc" } });
    const { entry } = await load("EXPENSE_PAYMENT", pays[1].id);
    expect([entry.sourceType, entry.sourceId]).toEqual(["EXPENSE_PAYMENT", pays[1].id]);
    expect(summary(entry)).toEqual(["debit expensesToPay 80.00", "credit cash 80.00"]);
  });

  it("an expense payment with no settledAmount settles its cash amount", async () => {
    const acc = await lyd();
    const cat = await createExpenseCategory({ name: "إيجار" });
    const x = await createExpense({ categoryId: cat.id, accountId: acc.id, amount: "700" });
    await payExpense(x.id, { amount: "700", accountId: acc.id });
    const pay = await prisma.accountTransaction.findFirstOrThrow({ where: { type: "EXPENSE" } });
    await prisma.accountTransaction.update({ where: { id: pay.id }, data: { settledAmount: null } });
    const { entry, fills } = await load("EXPENSE_PAYMENT", pay.id);
    expect(summary(entry)).toEqual(["debit expensesToPay 140.00", "credit cash 140.00"]);
    expect(fills.map((f) => f.what)).toContain("settledAmount 700.00 from the cash amount");
  });

  it("a payslip and a salary payment with an advance deduction", async () => {
    const acc = await lyd();
    const emp = await createEmployee({ name: "موظف", baseSalary: "2100", currency: "LYD", status: "ACTIVE" });
    await createAdvance({ employeeId: emp.id, amount: "700", accountId: acc.id });
    const slip = await createPayslip({ employeeId: emp.id, period: "2026-11" });
    const slipEntry = (await load("PAYSLIP", slip.id)).entry;
    expect(summary(slipEntry)).toEqual(["debit salaries 420.00", "credit salariesToPay 420.00"]);
    await paySalary(slip.id, { amount: "1400", advanceDeduction: "700", accountId: acc.id });
    const pay = await prisma.salaryPayment.findFirstOrThrow();
    const { entry } = await load("SALARY_PAYMENT", pay.id);
    expect(summary(entry)).toEqual(["debit salariesToPay 420.00", "credit cash 280.00", "credit salaryAdvances 140.00"]);
    const adv = await prisma.salaryAdvance.findFirstOrThrow();
    expect(summary((await load("SALARY_ADVANCE", adv.id)).entry)).toEqual(["debit salaryAdvances 140.00", "credit cash 140.00"]);
  });

  it("a loan and a repayment", async () => {
    const acc = await lyd();
    const p = await makeThirdParty();
    const loan = await createLoan({ counterpartyId: p.id, direction: "RECEIVABLE", currency: "LYD", principal: "7000", accountId: acc.id });
    expect(summary((await load("LOAN", loan.id)).entry)).toEqual(["debit loansGiven 1400.00", "credit cash 1400.00"]);
    await repayLoan(loan.id, { amount: "3500", accountId: acc.id });
    const rep = await prisma.creditEntry.findFirstOrThrow({ where: { type: "LOAN_REPAID" } });
    const { entry } = await load("LOAN_REPAYMENT", rep.id);
    expect([entry.sourceType, entry.sourceId]).toEqual(["LOAN_REPAYMENT", rep.id]);
    expect(summary(entry)).toEqual(["debit cash 700.00", "credit loansGiven 700.00"]);
  });

  it("a transfer", async () => {
    const a = await lyd();
    const b = await createAccount({ name: "مصرف", type: "CURRENT", currency: "LYD", isDefault: false });
    const tr = await createTransfer({ fromAccountId: a.id, toAccountId: b.id, fromAmount: "1000" });
    const { entry } = await load("BANK_TRANSFER", tr.id);
    expect(summary(entry)).toEqual(["debit cash 200.00", "credit cash 200.00"]);
  });

  it("a reversal of a manual cash row uses the original's rates", async () => {
    const acc = await lyd();
    const p = await makeThirdParty({ isVendor: false });
    const orig = await postManualTransaction({ kind: "RECEIVE", accountId: acc.id, counterpartyId: p.id, amount: "800", acceptCredit: true });
    await prisma.currencyRate.create({ data: { currency: "LYD", effectiveFrom: new Date(Date.now() - 1000), rateToMain: perMain("8") } });
    const rev = await reverseManualTransaction(orig.id, { reason: "typo" });
    const revRow = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: rev.id } });
    expect(perMainOf(revRow.rateToMain!).toString()).toBe("5");
    const { entry } = await load("MANUAL_CASH", rev.id);
    expect(summary(entry)).toEqual(["credit cash 160.00", "debit customerCredit 160.00"]);
  });

  async function crossedUndo() {
    const acc = await lyd();
    const p = await makeThirdParty({ isVendor: false });
    const opening = await postPartyOpeningBalance({ counterpartyId: p.id, currency: "LYD", direction: "RECEIVABLE", amount: "1000" });
    await postManualTransaction({ kind: "RECEIVE", accountId: acc.id, counterpartyId: p.id, amount: "700" });
    await reverseCreditEntry(opening.id, { reason: "typo" });
    const first = await prisma.creditEntry.findFirstOrThrow({ where: { reversalOfId: opening.id } });
    const second = await prisma.creditEntry.findFirstOrThrow({ where: { direction: "PAYABLE", counterpartyId: p.id } });
    return { first, second };
  }

  it("a crossed undo of a party balance books both rows as one entry", async () => {
    const { first, second } = await crossedUndo();
    expect(second.pairedWithId).toBe(first.id);
    const { entry } = await load("PARTY_ENTRY", first.id);
    expect(summary(entry)).toEqual(["credit receivables 60.00", "credit customerCredit 140.00", "debit openingBalances 200.00"]);
  });

  it("an old crossed reversal is paired by matching", async () => {
    const { first, second } = await crossedUndo();
    await prisma.creditEntry.update({ where: { id: second.id }, data: { pairedWithId: null } });
    const { entry, fills } = await load("PARTY_ENTRY", first.id);
    expect(summary(entry)).toEqual(["credit receivables 60.00", "credit customerCredit 140.00", "debit openingBalances 200.00"]);
    expect(fills.map((f) => f.what)).toContain(`paired with ${second.id} by matching`);
  });

  it("an unmatched crossed reversal is INVALID_FACTS", async () => {
    const { first, second } = await crossedUndo();
    await prisma.creditEntry.update({
      where: { id: second.id },
      data: { pairedWithId: null, valueDate: new Date(second.valueDate.getTime() + 86_400_000) },
    });
    await expect(load("PARTY_ENTRY", first.id)).rejects.toMatchObject({ code: "INVALID_FACTS" });
  });

  it("the paired row is never a source of its own", async () => {
    const { second } = await crossedUndo();
    await expect(load("PARTY_ENTRY", second.id)).rejects.toMatchObject({ code: "INVALID_FACTS" });
  });

  it("a party settlement", async () => {
    const a = await makeThirdParty({ name: "A", code: "A" });
    const b = await makeThirdParty({ name: "B", code: "B", isVendor: true });
    await prisma.$transaction(async (tx) => {
      await postCreditEntry(tx, { counterpartyId: a.id, currency: "USD", direction: "RECEIVABLE", type: "ACCRUED", amountDelta: D(1000) });
      await postCreditEntry(tx, { counterpartyId: b.id, currency: "USD", direction: "PAYABLE", type: "ACCRUED", amountDelta: D(1000) });
    });
    const s = await createPartySettlement({
      fromPartyId: a.id, fromCurrency: "USD", fromDirection: "RECEIVABLE", fromAmount: "1000",
      toPartyId: b.id, toCurrency: "USD", toDirection: "PAYABLE", rate: "1",
    });
    const { entry } = await load("PARTY_SETTLEMENT", s.id);
    expect([...summary(entry)].sort()).toEqual(["credit receivables 1000.00", "debit payables 1000.00"]);
  });

  it("firstRate skips a corrected row", async () => {
    const wrong = await prisma.currencyRate.create({ data: { currency: "LYD", effectiveFrom: new Date("1960-01-01T00:00:00Z"), rateToMain: perMain("4") } });
    await prisma.currencyRate.create({ data: { currency: "LYD", effectiveFrom: wrong.effectiveFrom, rateToMain: perMain("4.5"), correctsId: wrong.id } });
    expect(perMainOf((await prisma.$transaction((tx) => firstRate(tx, "LYD")))!).toString()).toBe("4.5");
  });

  it("a row from before the first rate is measured at the first rate and reported", async () => {
    const acc = await lyd();
    const cat = await createExpenseCategory({ name: "إيجار" });
    const x = await createExpense({ categoryId: cat.id, accountId: acc.id, amount: "700" });
    await prisma.expense.update({ where: { id: x.id }, data: { rateToMain: null, amountMain: null } });
    const { entry, fills } = await load("EXPENSE", x.id);
    expect(summary(entry)).toEqual(["debit expense 140.00", "credit expensesToPay 140.00"]);
    expect(fills.map((f) => f.what)).toEqual(["rateToMain 0.2 (first rate)", "main 140.00 from the amount"]);
  });

  it("an old salary cash row and an old expense on credit", async () => {
    const acc = await lyd();
    const t = await prisma.$transaction((tx) =>
      postTransaction(tx, { accountId: acc.id, type: "SALARY", amountDelta: D(-700), sourceType: "SALARY", sourceId: "gone" }),
    );
    expect(summary((await load("OLD_SALARY_CASH", t.id)).entry)).toEqual(["debit salaries 140.00", "credit cash 140.00"]);

    const v = await makeThirdParty({ isVendor: true });
    const cat = await createExpenseCategory({ name: "قديم" });
    const x = await createExpense({ categoryId: cat.id, accountId: acc.id, amount: "700" });
    const c = await prisma.$transaction((tx) =>
      postCreditEntry(tx, { counterpartyId: v.id, currency: "LYD", direction: "PAYABLE", type: "ACCRUED", amountDelta: D(700), sourceType: "EXPENSE", sourceId: x.id }),
    );
    expect(summary((await load("OLD_EXPENSE_CREDIT", c.id)).entry)).toEqual(["credit payables 140.00", "debit expense 140.00"]);
  });
});
