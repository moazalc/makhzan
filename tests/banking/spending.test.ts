import { perMainOf } from "@/lib/measure";
import { perMain as toRate } from "../helpers/rates";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeEmployee, makeThirdParty } from "../helpers/fixtures";
import { setJournalMode } from "../helpers/ledger";
import { netMain, openFailures } from "../ledger/live/helpers";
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
  payExpense,
  paySalary,
  repayLoan,
} from "@/modules/banking/service";
import { postManualTransaction, postPartyOpeningBalance, reverseManualTransaction } from "@/modules/banking/manual";
import { CHECKS } from "@/lib/reconcile/checks";
import { JOURNAL_CHECKS } from "@/lib/reconcile/journal";
import { runChecks } from "@/lib/reconcile/run";

// ---------------------------------------------------------------------------
// Dinars going out: rent, salaries, advances, exchanges. One rate per payment,
// typed on it, and the drawer's gain or loss worked out when they leave.
// Every test ends with the books, the money and the journal agreeing.
// ---------------------------------------------------------------------------

let lyd = "";
let usd = "";

async function rate(perMain: string) {
  await prisma.currencyRate.deleteMany({ where: { currency: "LYD" } });
  await prisma.currencyRate.create({
    data: { currency: "LYD", rateToMain: toRate(perMain), effectiveFrom: new Date("2020-01-01") },
  });
}

/** Dinars put in the drawer at a rate of their own. */
const fund = (amount: string, perMain?: string) =>
  postManualTransaction({
    kind: "OWNER_IN",
    accountId: lyd,
    amount,
    ...(perMain && { rate: String(1 / Number(perMain)) }),
  });

const balance = async (id: string) =>
  (await prisma.bankAccount.findUniqueOrThrow({ where: { id } })).balance.toFixed(2);
const worth = async (id: string) =>
  (await prisma.bankAccount.findUniqueOrThrow({ where: { id } })).bookWorthMain?.toFixed(2);
/** Exchange gain/loss so far: a loss is positive (it sits on the debit side). */
const exchangeLoss = () => netMain("realisedFx");

async function agree() {
  expect(await openFailures()).toEqual([]);
  const failed = [...(await runChecks(prisma, CHECKS)), ...(await runChecks(prisma, JOURNAL_CHECKS))].filter((r) => !r.ok);
  expect(failed).toEqual([]);
}

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await setJournalMode("SHADOW");
  await rate("7.3");
  const make = async (currency: "LYD" | "USD", openingBalance?: string) =>
    (await createAccount({ name: currency, type: "CASH", currency, isDefault: false, openingBalance })).id;
  lyd = await make("LYD");
  usd = await make("USD", "1000");
});

describe("an exchange", () => {
  it("takes what was given and what was received, and books the loss", async () => {
    await fund("1070", String(1070 / 150));
    expect(await worth(lyd)).toBe("150.00");
    const t = await createTransfer({ fromAccountId: lyd, toAccountId: usd, fromAmount: "1070", toAmount: "146.58" });

    expect(t.rate.toString()).toBe("0.136991");
    expect([await balance(lyd), await worth(lyd)]).toEqual(["0.00", "0.00"]);
    expect(await balance(usd)).toBe("1146.58");
    expect(await exchangeLoss()).toBe("3.42");
    await agree();
  });

  it("is refused without the amount received", async () => {
    await fund("100");
    await expect(
      createTransfer({ fromAccountId: lyd, toAccountId: usd, fromAmount: "100" }),
    ).rejects.toThrow("RECEIVED_REQUIRED");
  });
});

describe("an expense", () => {
  const expense = async (accountId: string, amount: string, r?: string) => {
    const category = await createExpenseCategory({ name: "إيجار" });
    return createExpense({ categoryId: category.id, accountId, amount, rate: r });
  };

  it("in dinars from the dinar drawer costs what the dinars are worth that day", async () => {
    await fund("730", "7"); // cost $104.29
    const rent = await expense(lyd, "730");
    expect(rent.amountMain!.toFixed(2)).toBe("100.00");
    await payExpense(rent.id, { amount: "730" });

    expect(await balance(lyd)).toBe("0.00");
    expect(await exchangeLoss()).toBe("4.29");
    await agree();
  });

  it("takes the rate typed on it over the one on file", async () => {
    // 7.5 dinars to the dollar, as the rate box submits it.
    const rent = await expense(lyd, "750", "0.133333333333333");
    expect([perMainOf(rent.rateToMain!).toString(), rent.amountMain!.toFixed(2)]).toEqual(["7.5", "100.00"]);
  });

  it("in dinars, paid from the dollar account at the rate typed", async () => {
    const rent = await expense(lyd, "730");
    const paid = await payExpense(rent.id, { amount: "730", accountId: usd, rate: "0.133333333333333" });

    const cash = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: paid.cashTxnId } });
    expect(cash.amountDelta.toFixed(2)).toBe("-97.33");
    expect(paid.status).toBe("PAID");
    expect(await exchangeLoss()).toBe("-2.67"); // a gain: $100 of rent for $97.33
    await agree();
  });

  it("is refused when nothing says what its dinars are worth", async () => {
    await prisma.currencyRate.deleteMany();
    await expect(expense(lyd, "100")).rejects.toThrow("RATE_REQUIRED");
  });
});

describe("salaries", () => {
  const employee = () => createEmployee({ name: "سالم", baseSalary: "1460", currency: "LYD", status: "ACTIVE" });

  it("a dinar salary, part from the drawer and part from the dollar account", async () => {
    await fund("730");
    const slip = await createPayslip({ employeeId: (await employee()).id, period: "2026-12" });
    await paySalary(slip.id, { amount: "730", accountId: lyd });
    await paySalary(slip.id, { amount: "730", accountId: usd, rate: "0.133333333333333" });

    expect(await balance(usd)).toBe("902.67");
    expect((await prisma.payslip.findUniqueOrThrow({ where: { id: slip.id } })).status).toBe("PAID");
    expect(await netMain("salariesToPay")).toBe("0.00");
    expect(await exchangeLoss()).toBe("-2.67");
    await agree();
  });

  it("an advance given in dollars and paid back in dinars", async () => {
    const e = await employee();
    await createAdvance({ employeeId: e.id, amount: "730", accountId: usd, rate: "0.1369863014" });
    expect(await balance(usd)).toBe("900.00");
    await createAdvanceRepayment({ employeeId: e.id, amount: "730", accountId: lyd });

    expect(await balance(lyd)).toBe("730.00");
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: e.id } })).advanceOutstanding.toFixed(2)).toBe("0.00");
    expect(await netMain("salaryAdvances")).toBe("0.00");
    await agree();
  });
});

describe("people who owe dollars and pay dinars", () => {
  const party = () => makeThirdParty({ isVendor: false });
  const owed = async (id: string) =>
    (await prisma.creditBalance.findFirstOrThrow({ where: { counterpartyId: id, currency: "USD", direction: "RECEIVABLE" } }))
      .balance.toFixed(2);

  it("a receipt takes the dollars off at the rate typed, and undoing it puts them back", async () => {
    const p = await party();
    await postPartyOpeningBalance({ counterpartyId: p.id, currency: "USD", direction: "RECEIVABLE", amount: "250" });
    const receipt = await postManualTransaction({
      kind: "RECEIVE", accountId: lyd, counterpartyId: p.id, amount: "100", debtCurrency: "USD", rate: "7.5",
    });

    expect([await balance(lyd), await worth(lyd), await owed(p.id)]).toEqual(["750.00", "100.00", "150.00"]);
    expect(receipt.description).toBe("100 USD @ 7.5");
    await agree();

    await reverseManualTransaction(receipt.id, { reason: "خطأ" });
    expect([await balance(lyd), await worth(lyd), await owed(p.id)]).toEqual(["0.00", "0.00", "250.00"]);
    await agree();
  });

  it("a dollar loan repaid in dinars", async () => {
    const p = await party();
    const loan = await createLoan({
      counterpartyId: p.id, direction: "RECEIVABLE", currency: "USD", principal: "200", accountId: usd,
    });
    await repayLoan(loan.id, { amount: "200", accountId: lyd, rate: "7.5" });

    expect([await balance(lyd), await worth(lyd)]).toEqual(["1500.00", "200.00"]);
    expect((await prisma.loan.findUniqueOrThrow({ where: { id: loan.id } })).status).toBe("SETTLED");
    expect(await exchangeLoss()).toBe("0.00");
    await agree();
  });
});

describe("the bank's reference", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("is kept on salaries, advances and loan repayments, as on every other payment", async () => {
    const accountId = (
      await createAccount({ name: "B", type: "CASH", currency: "USD", isDefault: false, openingBalance: "1000" })
    ).id;
    const employee = await makeEmployee({ currency: "USD", baseSalary: "100" });
    const slip = await createPayslip({ employeeId: employee.id, period: "2026-12" });
    const loan = await createLoan({
      counterpartyId: (await makeThirdParty()).id, direction: "RECEIVABLE", currency: "USD", principal: "50", accountId,
    });
    const pay = { amount: "10", accountId };
    const rows = [
      await paySalary(slip.id, { ...pay, externalRef: "R1" }),
      await createAdvance({ ...pay, employeeId: employee.id, externalRef: "R2" }),
      await createAdvanceRepayment({ ...pay, employeeId: employee.id, externalRef: "R3" }),
      await repayLoan(loan.id, { ...pay, externalRef: "R4" }),
    ];
    const refs = await Promise.all(
      rows.map(async (r) => (await prisma.accountTransaction.findUniqueOrThrow({ where: { id: r.cashTxnId! } })).externalRef),
    );
    expect(refs).toEqual(["R1", "R2", "R3", "R4"]);
  });
});
