import { perMain } from "../../helpers/rates";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../../helpers/db";
import { asSuperAdmin } from "../../helpers/auth";
import { makeThirdParty } from "../../helpers/fixtures";
import { setJournalMode } from "../../helpers/ledger";
import { activeFor, netMain, openFailures } from "./helpers";
import { activeEntryFor } from "@/lib/ledger/reverse";
import {
  createAccount,
  createAdvance,
  createAdvanceRepayment,
  createEmployee,
  createExpense,
  createExpenseCategory,
  createLoan,
  createPayslip,
  createTransfer,
  deleteExpense,
  payExpense,
  paySalary,
  repayLoan,
  reverseLoan,
  reverseTransfer,
  updateExpense,
} from "@/modules/banking/service";
import {
  postManualTransaction,
  postPartyAdjustment,
  postPartyOpeningBalance,
  reverseCreditEntry,
  reverseManualTransaction,
} from "@/modules/banking/manual";
import { createPartySettlement } from "@/modules/banking/settlements";

// The seeded USD cash rate is 5.

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await setJournalMode("SHADOW");
});

const lyd = (openingBalance = "100000") =>
  createAccount({ name: "صندوق", type: "CASH", currency: "LYD", isDefault: false, openingBalance });

const newRate = (rateToBase: string) =>
  prisma.currencyRate.create({ data: { currency: "LYD", effectiveFrom: new Date(Date.now() - 1000), rateToMain: perMain(rateToBase) } });

describe("live posting: banking", () => {
  it("every money action posts one entry", async () => {
    const acc = await lyd();
    const opening = await prisma.accountTransaction.findFirstOrThrow({ where: { accountId: acc.id, type: "OPENING" } });
    await activeFor("MANUAL_CASH", opening.id);

    const cat = await createExpenseCategory({ name: "إيجار" });
    const x = await createExpense({ categoryId: cat.id, accountId: acc.id, amount: "700" });
    await activeFor("EXPENSE", x.id);
    await payExpense(x.id, { amount: "700", accountId: acc.id });
    const xp = await prisma.accountTransaction.findFirstOrThrow({ where: { type: "EXPENSE" } });
    await activeFor("EXPENSE_PAYMENT", xp.id);

    const emp = await createEmployee({ name: "موظف", baseSalary: "2100", currency: "LYD", status: "ACTIVE" });
    const adv = await createAdvance({ employeeId: emp.id, amount: "700", accountId: acc.id });
    await activeFor("SALARY_ADVANCE", adv.id);
    const rep = await createAdvanceRepayment({ employeeId: emp.id, amount: "100", accountId: acc.id });
    await activeFor("ADVANCE_REPAYMENT", rep.id);
    const slip = await createPayslip({ employeeId: emp.id, period: "2026-11" });
    await activeFor("PAYSLIP", slip.id);
    await paySalary(slip.id, { amount: "1500", advanceDeduction: "600", accountId: acc.id });
    const sp = await prisma.salaryPayment.findFirstOrThrow();
    await activeFor("SALARY_PAYMENT", sp.id);

    const p = await makeThirdParty({ isVendor: false });
    const loan = await createLoan({ counterpartyId: p.id, direction: "RECEIVABLE", currency: "LYD", principal: "7000", accountId: acc.id });
    await activeFor("LOAN", loan.id);
    await repayLoan(loan.id, { amount: "1000", accountId: acc.id });
    const lr = await prisma.creditEntry.findFirstOrThrow({ where: { type: "LOAN_REPAID" } });
    await activeFor("LOAN_REPAYMENT", lr.id);

    const b = await createAccount({ name: "مصرف", type: "CURRENT", currency: "LYD", isDefault: false });
    const tr = await createTransfer({ fromAccountId: acc.id, toAccountId: b.id, fromAmount: "1000" });
    await activeFor("BANK_TRANSFER", tr.id);

    const m = await postManualTransaction({ kind: "RECEIVE", accountId: acc.id, counterpartyId: p.id, amount: "500", acceptCredit: true });
    await activeFor("MANUAL_CASH", m.id);
    const q = await makeThirdParty({ isVendor: false });
    const po = await postPartyOpeningBalance({ counterpartyId: q.id, currency: "LYD", direction: "RECEIVABLE", amount: "300" });
    await activeFor("PARTY_ENTRY", po.id);
    const pa = await postPartyAdjustment({ counterpartyId: q.id, currency: "LYD", direction: "RECEIVABLE", sign: "down", amount: "50", reason: "rounding" });
    await activeFor("PARTY_ENTRY", pa.id);

    const v = await makeThirdParty({ isVendor: true });
    await postPartyOpeningBalance({ counterpartyId: v.id, currency: "LYD", direction: "PAYABLE", amount: "200" });
    const s = await createPartySettlement({
      fromPartyId: q.id, fromCurrency: "LYD", fromDirection: "RECEIVABLE", fromAmount: "200",
      toPartyId: v.id, toCurrency: "LYD", toDirection: "PAYABLE", rate: "1",
    });
    await activeFor("PARTY_SETTLEMENT", s.id);

    expect(await openFailures()).toEqual([]);
  });

  it("editing an unpaid expense reposts it; deleting reverses it", async () => {
    const acc = await lyd();
    const cat = await createExpenseCategory({ name: "إيجار" });
    const x = await createExpense({ categoryId: cat.id, accountId: acc.id, amount: "700", date: "2026-11-10" });
    const first = await activeFor("EXPENSE", x.id);
    await updateExpense(x.id, { categoryId: cat.id, accountId: acc.id, amount: "1000", date: "2026-11-12" });
    const second = await activeFor("EXPENSE", x.id);
    expect(second).not.toBe(first);
    const reversal = await prisma.journalEntry.findFirstOrThrow({ where: { reversesId: first } });
    expect(reversal.date.toISOString().slice(0, 10)).toBe("2026-11-10");
    expect(await netMain("expensesToPay")).toBe("-200.00");
    await deleteExpense(x.id);
    expect(await activeEntryFor(prisma, "EXPENSE", x.id)).toBeNull();
    expect(await netMain("expensesToPay")).toBe("0.00");
  });

  it("reversing a transfer reverses its entry", async () => {
    const a = await lyd();
    const b = await createAccount({ name: "مصرف", type: "CURRENT", currency: "LYD", isDefault: false });
    const tr = await createTransfer({ fromAccountId: a.id, toAccountId: b.id, fromAmount: "1000" });
    const entry = await activeFor("BANK_TRANSFER", tr.id);
    const rev = await reverseTransfer(tr.id);
    expect(await activeEntryFor(prisma, "BANK_TRANSFER", tr.id)).toBeNull();
    expect(await prisma.journalEntry.count({ where: { reversesId: entry } })).toBe(1);
    expect(await activeEntryFor(prisma, "BANK_TRANSFER", rev.id)).toBeNull();
    expect(await openFailures()).toEqual([]);
  });

  it("reversing a loan reverses its entry", async () => {
    const acc = await lyd();
    const p = await makeThirdParty();
    const loan = await createLoan({ counterpartyId: p.id, direction: "PAYABLE", currency: "LYD", principal: "7000", accountId: acc.id });
    const entry = await activeFor("LOAN", loan.id);
    await reverseLoan(loan.id);
    expect(await activeEntryFor(prisma, "LOAN", loan.id)).toBeNull();
    expect(await prisma.journalEntry.count({ where: { reversesId: entry } })).toBe(1);
    expect(await netMain("loansTaken")).toBe("0.00");
  });

  it("reversing a manual cash row books the reversal at the original's rates", async () => {
    const acc = await lyd();
    const p = await makeThirdParty({ isVendor: false });
    const m = await postManualTransaction({ kind: "RECEIVE", accountId: acc.id, counterpartyId: p.id, amount: "800", acceptCredit: true });
    await newRate("8");
    const rev = await reverseManualTransaction(m.id, { reason: "typo" });
    await activeFor("MANUAL_CASH", rev.id);
    expect(await netMain("customerCredit")).toBe("0.00");
    expect(await openFailures()).toEqual([]);
  });

  it("a crossed undo of a party balance is one entry that cancels in USD", async () => {
    const acc = await lyd("0");
    const p = await makeThirdParty({ isVendor: false });
    const opening = await postPartyOpeningBalance({ counterpartyId: p.id, currency: "LYD", direction: "RECEIVABLE", amount: "1000" });
    await newRate("8");
    await postManualTransaction({ kind: "RECEIVE", accountId: acc.id, counterpartyId: p.id, amount: "700" });
    await reverseCreditEntry(opening.id, { reason: "typo" });
    const first = await prisma.creditEntry.findFirstOrThrow({ where: { reversalOfId: opening.id } });
    await activeFor("PARTY_ENTRY", first.id);
    expect(await netMain("openingBalances")).toBe("0.00");
    expect(await openFailures()).toEqual([]);
  });
});
