import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeThirdParty } from "../helpers/fixtures";
import {
  accountFlowsThisMonth,
  createAccount,
  createExpense,
  createExpenseCategory,
  createTransfer,
  getExpenseSummary,
  listExpenses,
  listTransactions,
  payExpense,
} from "@/modules/banking/service";
import { postManualTransaction, reverseManualTransaction } from "@/modules/banking/manual";

// ---------------------------------------------------------------------------
// The banking pages' figures (2026-09-22 redesign): each account's money in
// and out this month, the ledger's in/out chip, and the expense list's chips
// and totals.
// ---------------------------------------------------------------------------

const page = { page: 1, pageSize: 50, q: "", sort: null };
const account = (over: Partial<Parameters<typeof createAccount>[0]> = {}) => ({
  name: "حساب",
  type: "CASH" as const,
  currency: "LYD" as const,
  isDefault: false,
  ...over,
});

async function partyWithReceivable(amount: string) {
  const party = await makeThirdParty();
  await prisma.creditBalance.create({
    data: { counterpartyId: party.id, currency: "LYD", direction: "RECEIVABLE", balance: dec(amount) },
  });
  return party;
}

describe("accountFlowsThisMonth", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("counts transfers for the account, leaves the opening out, and nets a reversed mistake to nothing", async () => {
    const safe = await createAccount(account({ openingBalance: "1000" }));
    const till = await createAccount(account());
    await createTransfer({ fromAccountId: safe.id, toAccountId: till.id, fromAmount: "300" });

    const party = await partyWithReceivable("5000");
    await postManualTransaction({ kind: "RECEIVE", accountId: safe.id, counterpartyId: party.id, amount: "200" });
    const wrong = await postManualTransaction({
      kind: "RECEIVE",
      accountId: safe.id,
      counterpartyId: party.id,
      amount: "999",
    });
    await reverseManualTransaction(wrong.id, { reason: "typo" });

    const flows = await accountFlowsThisMonth([safe.id, till.id]);
    expect(flows.get(safe.id)!.inflow.equals(dec(200))).toBe(true);
    expect(flows.get(safe.id)!.outflow.equals(dec(300))).toBe(true);
    expect(flows.get(till.id)!.inflow.equals(dec(300))).toBe(true);
    expect(flows.get(till.id)!.outflow.equals(dec(0))).toBe(true);
    expect(flows.get(till.id)!.lastAt).not.toBeNull();
  });

  it("says an account that never moved never moved", async () => {
    const idle = await createAccount(account());
    const flows = await accountFlowsThisMonth([idle.id]);
    expect(flows.get(idle.id)).toEqual({
      inflow: dec(0),
      outflow: dec(0),
      inflowMain: dec(0),
      outflowMain: dec(0),
      lastAt: null,
    });
  });
});

describe("ledger in/out chip", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("keeps the running balance of the whole account on a filtered page", async () => {
    const safe = await createAccount(account({ openingBalance: "1000" }));
    const till = await createAccount(account());
    await createTransfer({ fromAccountId: safe.id, toAccountId: till.id, fromAmount: "300" });

    const out = await listTransactions({ ...page, accountId: safe.id, direction: "out" });
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0].amountDelta.equals(dec(-300))).toBe(true);
    // 1000 opening, then −300: the balance after it is 700, not −300.
    expect(out.rows[0].runningBalance.equals(dec(700))).toBe(true);

    const ins = await listTransactions({ ...page, accountId: safe.id, direction: "in" });
    expect(ins.rows.map((r) => r.type)).toEqual(["OPENING"]);
  });
});

describe("expense chips and totals", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("'unpaid' includes part-paid; the totals are this month's spend and what is still owed", async () => {
    const acc = await createAccount(account({ openingBalance: "1000" }));
    const category = await createExpenseCategory({ name: "كهرباء" });
    const unpaid = await createExpense({ categoryId: category.id, accountId: acc.id, amount: "100" });
    const partly = await createExpense({ categoryId: category.id, accountId: acc.id, amount: "80" });
    await payExpense(partly.id, { amount: "30" });
    const paid = await createExpense({ categoryId: category.id, accountId: acc.id, amount: "50" });
    await payExpense(paid.id, { amount: "50" });

    const { rows } = await listExpenses({ ...page, view: "unpaid" });
    expect(new Set(rows.map((r) => r.id))).toEqual(new Set([unpaid.id, partly.id]));

    const summary = await getExpenseSummary();
    expect(summary.counts).toEqual({ unpaid: 2, paid: 1 });
    // One dollar total at the seeded 5 LYD per USD, and the dinars it is made of.
    const plain = (t: typeof summary.toPay) => ({
      main: t.main?.toString(),
      lines: t.lines.map((l) => `${l.currency} ${l.total}`),
    });
    expect(plain(summary.spentThisMonth)).toEqual({ main: "46", lines: ["LYD 230"] });
    expect(plain(summary.toPay)).toEqual({ main: "30", lines: ["LYD 150"] });
  });
});
