import { Prisma, type CreditEntry, type Currency } from "@/lib/generated/prisma/client";
import { periodOf } from "../post";
import { payExpense, recordExpense } from "../rules/expenses";
import { giveAdvance, issuePayslip, paySalary, repayAdvance } from "../rules/payroll";
import { giveLoan, repayLoan } from "../rules/loans";
import { bankTransfer, manualCash } from "../rules/cash";
import { currencyPerMain } from "../rules/lines";
import { partyEntry, partySettlement } from "../rules/parties";
import { oldExpenseCredit, oldSalaryCash } from "../rules/old";
import type { PartyMove } from "../rules/party";
import { RuleError } from "../rules/types";
import type { Fill, Loaded, Loader, SourceType } from "../source";
import { before, measured } from "./fill";

// ---------------------------------------------------------------------------
// Fact loaders for money rows (books 2d, Task 3): expenses, salaries,
// advances, loans, transfers, hand-entered cash and party balances. Each reads
// the columns its rule's facts name and nothing else; "before" figures count
// siblings by (createdAt, id), never journal balances.
// ---------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;
const ZERO = new Prisma.Decimal(0);

const partySelect = { counterparty: { select: { isVendor: true } } } as const;

function moveOf(e: {
  counterpartyId: string;
  direction: PartyMove["direction"];
  amountDelta: Prisma.Decimal;
  counterparty: { isVendor: boolean };
}): PartyMove {
  return { counterpartyId: e.counterpartyId, isVendor: e.counterparty.isVendor, direction: e.direction, amountDelta: e.amountDelta };
}

async function timezoneOf(tx: Tx): Promise<string> {
  const s = await tx.appSettings.findUnique({ where: { id: "app" }, select: { timezone: true } });
  return s?.timezone ?? "Africa/Tripoli";
}

const loadExpense: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const x = await tx.expense.findUniqueOrThrow({ where: { id } });
  const m = await measured({ ...x, base: x.amountBase, usd: x.amountMain }, ctx, fills, "Expense", id);
  return {
    fills,
    entry: recordExpense({
      expenseId: x.id, date: x.date, categoryId: x.categoryId, amount: x.amount, currency: x.currency,
      exchangeRate: x.exchangeRate, usdRate: m.usdRate, amountMain: m.usd,
    }),
  };
};

const loadExpensePayment: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const t = await tx.accountTransaction.findUniqueOrThrow({ where: { id }, include: { account: { select: { currency: true } } } });
  if (t.type !== "EXPENSE" || !t.sourceId) throw new RuleError("INVALID_FACTS", `${id} is not an expense payment`);
  const x = await tx.expense.findUniqueOrThrow({ where: { id: t.sourceId } });
  const xm = await measured({ ...x, base: x.amountBase, usd: x.amountMain }, ctx, fills, "Expense", x.id);
  const cm = await measured({ currency: t.account.currency, exchangeRate: t.exchangeRate, usdRate: t.usdRate, base: t.amountDeltaBase, usd: t.amountDeltaMain }, ctx, fills, "AccountTransaction", id);
  // An expense paid from an account in its own currency settles what left the account.
  const settledOf = (row: { settledAmount: Prisma.Decimal | null; amountDelta: Prisma.Decimal }) =>
    row.settledAmount ?? (t.account.currency === x.currency ? row.amountDelta.abs() : null);
  const settled = settledOf(t);
  if (t.settledAmount === null && settled !== null) fills.push({ kind: "AccountTransaction", id, what: `settledAmount ${settled.toFixed(2)} from the cash amount` });
  const earlier = await tx.accountTransaction.findMany({
    where: { type: "EXPENSE", sourceId: x.id, ...before(t) },
    select: { settledAmount: true, amountDelta: true },
  });
  const settledBefore = earlier.reduce((s, r) => s.plus(settledOf(r) ?? ZERO), ZERO);
  return {
    fills,
    entry: payExpense({
      cashTxnId: t.id, date: t.valueDate,
      expense: { amount: x.amount, currency: x.currency, exchangeRate: x.exchangeRate, usdRate: xm.usdRate, amountMain: xm.usd },
      settledAmount: settled, settledBefore, bankAccountId: t.accountId, accountCurrency: t.account.currency,
      cashAmount: t.amountDelta, cashExchangeRate: t.exchangeRate, cashUsdRate: cm.usdRate, cashMain: cm.usd,
    }),
  };
};

const loadPayslip: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const p = await tx.payslip.findUniqueOrThrow({ where: { id } });
  const m = await measured({ ...p, base: p.grossSalaryBase, usd: p.grossSalaryMain }, ctx, fills, "Payslip", id);
  return {
    fills,
    entry: issuePayslip({
      payslipId: p.id, employeeId: p.employeeId, period: p.period, createdAt: p.createdAt,
      createdPeriod: periodOf(p.createdAt, await timezoneOf(tx)),
      gross: p.grossSalary, grossMain: m.usd, currency: p.currency, exchangeRate: p.exchangeRate, usdRate: m.usdRate,
    }),
  };
};

/**
 * The cash row a payroll document posted, when it left (or reached) an account
 * in another currency. Null in the ordinary case: the document says it all.
 */
async function crossedCash(tx: Tx, sourceType: string, sourceId: string, currency: Currency) {
  const t = await tx.accountTransaction.findFirst({
    where: { sourceType, sourceId, account: { currency: { not: currency } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: { account: { select: { currency: true } } },
  });
  if (!t) return null;
  return {
    amount: t.amountDelta.abs(),
    currency: t.account.currency,
    rate: currencyPerMain(t.account.currency, t.exchangeRate, t.usdRate),
    usd: t.amountDeltaMain,
  };
}

const loadSalaryPayment: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const s = await tx.salaryPayment.findUniqueOrThrow({ where: { id }, include: { payslip: true } });
  const p = s.payslip;
  const pm = await measured({ ...p, base: p.grossSalaryBase, usd: p.grossSalaryMain }, ctx, fills, "Payslip", p.id);
  const sm = await measured({ ...s, base: s.amountBase, usd: s.amountMain }, ctx, fills, "SalaryPayment", id);
  const earlier = await tx.salaryPayment.findMany({
    where: { payslipId: p.id, ...before(s) },
    select: { amount: true, advanceDeduction: true },
  });
  return {
    fills,
    entry: paySalary({
      paymentId: s.id, date: s.date, employeeId: p.employeeId,
      currency: s.currency, exchangeRate: s.exchangeRate, usdRate: sm.usdRate,
      payslip: { currency: p.currency, exchangeRate: p.exchangeRate, usdRate: pm.usdRate, gross: p.grossSalary, grossMain: pm.usd },
      settledBefore: earlier.reduce((sum, r) => sum.plus(r.amount).plus(r.advanceDeduction), ZERO),
      amount: s.amount, amountMain: sm.usd, bankAccountId: s.accountId, advanceDeduction: s.advanceDeduction,
      cash: await crossedCash(tx, "SALARY", s.id, s.currency),
    }),
  };
};

function advanceLoader(table: "salaryAdvance" | "advanceRepayment", kind: string, given: boolean): Loader {
  return async (tx, id, ctx) => {
    const fills: Fill[] = [];
    const a =
      table === "salaryAdvance"
        ? await tx.salaryAdvance.findUniqueOrThrow({ where: { id } })
        : await tx.advanceRepayment.findUniqueOrThrow({ where: { id } });
    const m = await measured({ ...a, base: a.amountBase, usd: a.amountMain }, ctx, fills, kind, id);
    const facts = {
      id: a.id, date: a.date, employeeId: a.employeeId, bankAccountId: a.accountId, amount: a.amount,
      amountMain: m.usd, currency: a.currency, exchangeRate: a.exchangeRate, usdRate: m.usdRate,
      cash: await crossedCash(tx, given ? "ADVANCE" : "ADVANCE_REPAYMENT", a.id, a.currency),
    };
    return { fills, entry: given ? giveAdvance(facts) : repayAdvance(facts) };
  };
}

async function loanFacts(tx: Tx, loanId: string, ctx: Parameters<Loader>[2], fills: Fill[]) {
  const l = await tx.loan.findUniqueOrThrow({ where: { id: loanId } });
  const m = await measured({ ...l, base: l.principalBase, usd: l.principalMain }, ctx, fills, "Loan", l.id);
  return {
    l,
    facts: {
      counterpartyId: l.counterpartyId, direction: l.direction, currency: l.currency, principal: l.principal,
      principalMain: m.usd, exchangeRate: l.exchangeRate, usdRate: m.usdRate,
    },
  };
}

const loadLoan: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const { l, facts } = await loanFacts(tx, id, ctx, fills);
  return { fills, entry: giveLoan({ ...facts, loanId: l.id, date: l.date, bankAccountId: l.accountId }) };
};

const loadLoanRepayment: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const e = await tx.creditEntry.findUniqueOrThrow({ where: { id } });
  if (e.type !== "LOAN_REPAID" || !e.sourceId) throw new RuleError("INVALID_FACTS", `${id} is not a loan repayment`);
  const { facts } = await loanFacts(tx, e.sourceId, ctx, fills);
  const earlier = await tx.creditEntry.findMany({
    where: { type: "LOAN_REPAID", sourceType: "LOAN", sourceId: e.sourceId, ...before(e) },
    select: { amountDelta: true },
  });
  let cash = null;
  if (e.cashTxnId) {
    const t = await tx.accountTransaction.findUniqueOrThrow({ where: { id: e.cashTxnId }, include: { account: { select: { currency: true } } } });
    const cm = await measured({ currency: t.account.currency, exchangeRate: t.exchangeRate, usdRate: t.usdRate, base: t.amountDeltaBase, usd: t.amountDeltaMain }, ctx, fills, "AccountTransaction", t.id);
    cash = { bankAccountId: t.accountId, currency: t.account.currency, amount: t.amountDelta.abs(), usd: cm.usd, exchangeRate: t.exchangeRate, usdRate: cm.usdRate };
  }
  return {
    fills,
    entry: repayLoan({
      creditEntryId: e.id, date: e.valueDate, loan: facts, amount: e.amountDelta.abs(),
      repaidBefore: earlier.reduce((s, r) => s.plus(r.amountDelta.abs()), ZERO), cash,
    }),
  };
};

const loadTransfer: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const tr = await tx.accountTransfer.findUniqueOrThrow({
    where: { id },
    include: { transactions: { include: { account: { select: { currency: true } } } } },
  });
  const leg = async (type: "TRANSFER_OUT" | "TRANSFER_IN") => {
    const t = tr.transactions.find((r) => r.type === type);
    if (!t) throw new RuleError("INVALID_FACTS", `transfer ${id} has no ${type} row`);
    const m = await measured({ currency: t.account.currency, exchangeRate: t.exchangeRate, usdRate: t.usdRate, base: t.amountDeltaBase, usd: t.amountDeltaMain }, ctx, fills, "AccountTransaction", t.id);
    return {
      bankAccountId: t.accountId, currency: t.account.currency, amountDelta: t.amountDelta,
      amountDeltaMain: m.usd, exchangeRate: t.exchangeRate, usdRate: m.usdRate,
    };
  };
  return { fills, entry: bankTransfer({ transferId: tr.id, date: tr.valueDate, out: await leg("TRANSFER_OUT"), into: await leg("TRANSFER_IN") }) };
};

const MANUAL_CASH_TYPES = ["OPENING", "ADJUSTMENT", "MANUAL_IN", "MANUAL_OUT", "OWNER_IN", "OWNER_OUT"] as const;

const loadManualCash: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const t = await tx.accountTransaction.findUniqueOrThrow({
    where: { id },
    include: {
      account: { select: { currency: true } },
      reversalOf: { select: { exchangeRate: true, usdRate: true, id: true } },
      creditSettlements: { include: partySelect, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
  });
  const type = MANUAL_CASH_TYPES.find((x) => x === t.type);
  if (!type) throw new RuleError("INVALID_FACTS", `${id} is not a hand-entered cash row`);
  // A reversal is valued at the reversed row's rates, so the pair cancels in USD.
  const rates = t.reversalOf ?? t;
  const m = await measured({ currency: t.account.currency, exchangeRate: rates.exchangeRate, usdRate: rates.usdRate }, ctx, fills, "AccountTransaction", t.reversalOf?.id ?? id);
  // A receipt may settle a debt in another currency than the money itself.
  const other = t.creditSettlements.find((e) => e.currency !== t.account.currency);
  const debt =
    other && t.settledAmount
      ? { amount: t.settledAmount, currency: other.currency, rate: currencyPerMain(other.currency, other.exchangeRate, other.usdRate) }
      : null;
  return {
    fills,
    entry: manualCash({
      cashTxnId: t.id, date: t.valueDate, type, bankAccountId: t.accountId, currency: t.account.currency,
      amountDelta: t.amountDelta, exchangeRate: rates.exchangeRate, usdRate: m.usdRate,
      credits: t.creditSettlements.map(moveOf), debt,
    }),
  };
};

/**
 * The second row of an undo that crossed sides, for rows written before
 * pairedWithId existed: the cash-less MANUAL row on the other side, same party,
 * currency, type and value date, written within a second, for exactly what the
 * original moved beyond the linked row.
 */
export async function matchOldPair(
  tx: Tx,
  row: Pick<CreditEntry, "id" | "counterpartyId" | "currency" | "direction" | "type" | "valueDate" | "createdAt">,
  remainder: Prisma.Decimal,
) {
  const candidates = await tx.creditEntry.findMany({
    where: {
      id: { not: row.id },
      counterpartyId: row.counterpartyId,
      currency: row.currency,
      direction: row.direction === "RECEIVABLE" ? "PAYABLE" : "RECEIVABLE",
      type: row.type,
      sourceType: "MANUAL",
      cashTxnId: null,
      reversalOfId: null,
      pairedWithId: null,
      valueDate: row.valueDate,
      createdAt: { gte: new Date(row.createdAt.getTime() - 1000), lte: new Date(row.createdAt.getTime() + 1000) },
      amountDelta: remainder,
    },
    include: partySelect,
  });
  return candidates.length === 1 ? candidates[0] : null;
}

const loadPartyEntry: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const e = await tx.creditEntry.findUniqueOrThrow({
    where: { id },
    include: { ...partySelect, reversalOf: true, pairedBy: { include: partySelect } },
  });
  if (e.sourceType !== "MANUAL" || e.cashTxnId) throw new RuleError("INVALID_FACTS", `${id} is not a cash-less manual entry`);
  if (e.pairedWithId) throw new RuleError("INVALID_FACTS", `${id} is booked with ${e.pairedWithId}`);
  if (e.type !== "OPENING" && e.type !== "ADJUSTMENT") throw new RuleError("INVALID_FACTS", `${id} is ${e.type}`);

  const moves = [moveOf(e)];
  if (e.pairedBy) {
    moves.push(moveOf(e.pairedBy));
  } else if (e.reversalOf && e.amountDelta.abs().lt(e.reversalOf.amountDelta.abs())) {
    // An undo that crossed sides before the link column existed.
    const remainder = e.reversalOf.amountDelta.abs().minus(e.amountDelta.abs());
    const pair = await matchOldPair(tx, e, remainder);
    if (!pair) throw new RuleError("INVALID_FACTS", `unpaired crossed reversal ${id}`);
    fills.push({ kind: "CreditEntry", id, what: `paired with ${pair.id} by matching` });
    moves.push(moveOf(pair));
  }
  const rates = e.reversalOf ?? e;
  const m = await measured({ currency: e.currency, exchangeRate: rates.exchangeRate, usdRate: rates.usdRate }, ctx, fills, "CreditEntry", rates.id);
  return {
    fills,
    entry: partyEntry({
      moves, creditEntryId: e.id, date: e.valueDate, type: e.type, currency: e.currency,
      exchangeRate: rates.exchangeRate, usdRate: m.usdRate,
    }),
  };
};

const loadSettlement: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const s = await tx.partySettlement.findUniqueOrThrow({ where: { id } });
  const rows = await tx.creditEntry.findMany({
    where: { type: "PARTY_SETTLEMENT", sourceType: "SETTLEMENT", sourceId: id },
    include: partySelect,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const legs = [];
  for (const r of rows) {
    const m = await measured({ currency: r.currency, exchangeRate: r.exchangeRate, usdRate: r.usdRate }, ctx, fills, "CreditEntry", r.id);
    legs.push({ ...moveOf(r), currency: r.currency, exchangeRate: r.exchangeRate, usdRate: m.usdRate });
  }
  return { fills, entry: partySettlement({ settlementId: s.id, date: s.valueDate, legs }) };
};

const loadOldSalaryCash: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const t = await tx.accountTransaction.findUniqueOrThrow({ where: { id }, include: { account: { select: { currency: true } } } });
  if (t.type !== "SALARY") throw new RuleError("INVALID_FACTS", `${id} is not a salary row`);
  const m = await measured({ currency: t.account.currency, exchangeRate: t.exchangeRate, usdRate: t.usdRate, base: t.amountDeltaBase, usd: t.amountDeltaMain }, ctx, fills, "AccountTransaction", id);
  return {
    fills,
    entry: oldSalaryCash({
      cashTxnId: t.id, date: t.valueDate, bankAccountId: t.accountId, currency: t.account.currency,
      amountDelta: t.amountDelta, exchangeRate: t.exchangeRate, usdRate: m.usdRate, amountDeltaMain: m.usd,
    }),
  };
};

const loadOldExpenseCredit: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const e = await tx.creditEntry.findUniqueOrThrow({ where: { id }, include: partySelect });
  if (e.type !== "ACCRUED" || e.sourceType !== "EXPENSE") throw new RuleError("INVALID_FACTS", `${id} is not an old expense on credit`);
  const x = e.sourceId ? await tx.expense.findUnique({ where: { id: e.sourceId }, select: { categoryId: true } }) : null;
  const m = await measured({ currency: e.currency, exchangeRate: e.exchangeRate, usdRate: e.usdRate }, ctx, fills, "CreditEntry", id);
  return {
    fills,
    entry: oldExpenseCredit({
      creditEntryId: e.id, date: e.valueDate, categoryId: x?.categoryId ?? null, move: moveOf(e),
      currency: e.currency, exchangeRate: e.exchangeRate, usdRate: m.usdRate,
    }),
  };
};

export const MONEY_LOADERS: Partial<Record<SourceType, Loader>> = {
  EXPENSE: loadExpense,
  EXPENSE_PAYMENT: loadExpensePayment,
  PAYSLIP: loadPayslip,
  SALARY_PAYMENT: loadSalaryPayment,
  SALARY_ADVANCE: advanceLoader("salaryAdvance", "SalaryAdvance", true),
  ADVANCE_REPAYMENT: advanceLoader("advanceRepayment", "AdvanceRepayment", false),
  LOAN: loadLoan,
  LOAN_REPAYMENT: loadLoanRepayment,
  BANK_TRANSFER: loadTransfer,
  MANUAL_CASH: loadManualCash,
  PARTY_ENTRY: loadPartyEntry,
  PARTY_SETTLEMENT: loadSettlement,
  OLD_SALARY_CASH: loadOldSalaryCash,
  OLD_EXPENSE_CREDIT: loadOldExpenseCredit,
};

export type { Loaded };
