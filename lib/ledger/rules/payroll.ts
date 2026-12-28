import type { Currency, Prisma } from "@/lib/generated/prisma/client";
import { clearedMain, credit, currencyPerMain, debit, requireMain, usdHeld, usdOf, type Held } from "./lines";
import { RuleError, type RuleEntry, type RuleLine } from "./types";

type Measured = {
  /** The row's currency */
  currency: Currency;
  /** The row's exchangeRate */
  exchangeRate: Prisma.Decimal;
  /** The row's usdRate */
  usdRate: Prisma.Decimal | null;
};

const held = (amount: Prisma.Decimal, m: Measured) => ({
  amount,
  currency: m.currency,
  rate: currencyPerMain(m.currency, m.exchangeRate, m.usdRate),
});

/** A cash row in another currency than the record it belongs to. */
export type CashHeld = Held & { usd: Prisma.Decimal | null };

export type PayslipFacts = Measured & {
  /** Payslip.id */
  payslipId: string;
  /** Payslip.employeeId */
  employeeId: string;
  /** Payslip.period, "YYYY-MM" */
  period: string;
  /** Payslip.createdAt */
  createdAt: Date;
  /** periodOf(Payslip.createdAt, AppSettings.timezone) */
  createdPeriod: string;
  /** Payslip.grossSalary */
  gross: Prisma.Decimal;
  /** Payslip.grossSalaryMain */
  grossMain: Prisma.Decimal | null;
};

/**
 * A salary counts in the month its payslip is for. Created in that month, the
 * payslip keeps its own date; created later it takes the month's last day,
 * created earlier the first (noon UTC, so every business timezone agrees).
 */
export function payslipDate(f: Pick<PayslipFacts, "period" | "createdAt" | "createdPeriod">): Date {
  if (f.createdPeriod === f.period) return f.createdAt;
  const [year, month] = f.period.split("-").map(Number);
  return f.createdPeriod > f.period
    ? new Date(Date.UTC(year, month, 0, 12))
    : new Date(Date.UTC(year, month - 1, 1, 12));
}

/** Dr salaries, Cr salariesToPay. */
export function issuePayslip(f: PayslipFacts): RuleEntry {
  const usd = requireMain(f.grossMain, "Payslip.grossSalaryMain");
  return {
    date: payslipDate(f),
    sourceType: "PAYSLIP",
    sourceId: f.payslipId,
    lines: [
      ...debit({ system: "salaries" }, usd, usdHeld(usd)),
      ...credit({ system: "salariesToPay" }, usd, held(f.gross, f), { employeeId: f.employeeId }),
    ],
  };
}

/** The Measured fields are the SalaryPayment row's. */
export type SalaryPaymentFacts = Measured & {
  /** SalaryPayment.id */
  paymentId: string;
  /** SalaryPayment.date */
  date: Date;
  /** Payslip.employeeId */
  employeeId: string;
  /** The payslip being paid */
  payslip: Measured & Pick<PayslipFacts, "gross" | "grossMain">;
  /** Sum of amount + advanceDeduction over the payslip's earlier payments (by createdAt, then id) */
  settledBefore: Prisma.Decimal;
  /** SalaryPayment.amount */
  amount: Prisma.Decimal;
  /** SalaryPayment.amountMain */
  amountMain: Prisma.Decimal | null;
  /** SalaryPayment.accountId; null when nothing but a deduction */
  bankAccountId: string | null;
  /** What left the account, when it is not in the payslip's currency */
  cash?: CashHeld | null;
  /** SalaryPayment.advanceDeduction */
  advanceDeduction: Prisma.Decimal;
};

/**
 * Dr salariesToPay at the USD the payslip was booked at; Cr cash and
 * salaryAdvances at the payment's own rate. The gap is realised FX.
 */
export function paySalary(f: SalaryPaymentFacts): RuleEntry {
  const grossMain = requireMain(f.payslip.grossMain, "Payslip.grossSalaryMain");
  if (f.amount.lt(0) || f.advanceDeduction.lt(0)) {
    throw new RuleError("INVALID_FACTS", "a salary payment cannot be negative");
  }
  const settled = f.amount.plus(f.advanceDeduction);
  const owedMain = clearedMain(grossMain, f.payslip.gross, f.settledBefore, settled);
  const employee = { employeeId: f.employeeId };

  const lines: RuleLine[] = debit({ system: "salariesToPay" }, owedMain, held(settled, f.payslip), employee);
  let gap = owedMain;
  if (f.amount.gt(0)) {
    if (f.bankAccountId === null) throw new RuleError("INVALID_FACTS", "a cash salary payment needs an account");
    const cashMain = f.cash
      ? requireMain(f.cash.usd, "AccountTransaction.amountDeltaMain").abs()
      : requireMain(f.amountMain, "SalaryPayment.amountMain");
    gap = gap.minus(cashMain);
    lines.push(
      ...credit({ cash: f.bankAccountId }, cashMain, f.cash ?? held(f.amount, f), { bankAccountId: f.bankAccountId }),
    );
  }
  if (f.advanceDeduction.gt(0)) {
    const advanceMain = usdOf(f.advanceDeduction, f.currency, f.exchangeRate, f.usdRate);
    gap = gap.minus(advanceMain);
    lines.push(...credit({ system: "salaryAdvances" }, advanceMain, held(f.advanceDeduction, f), employee));
  }
  lines.push(...credit({ system: "realisedFx" }, gap, usdHeld(gap)));

  return { date: f.date, sourceType: "SALARY_PAYMENT", sourceId: f.paymentId, lines };
}

/** One SalaryAdvance or AdvanceRepayment row; every field is the row's own column. */
export type AdvanceFacts = Measured & {
  id: string;
  date: Date;
  employeeId: string;
  /** accountId */
  bankAccountId: string;
  amount: Prisma.Decimal;
  amountMain: Prisma.Decimal | null;
  /** What moved in the account, when it is not in the employee's currency */
  cash?: CashHeld | null;
};

function advanceLines(f: AdvanceFacts, given: boolean): RuleLine[] {
  const usd = requireMain(f.amountMain, given ? "SalaryAdvance.amountMain" : "AdvanceRepayment.amountMain");
  const h = held(f.amount, f);
  const cash = { cash: f.bankAccountId };
  const cashTags = { bankAccountId: f.bankAccountId };
  const advances = { system: "salaryAdvances" } as const;
  const employee = { employeeId: f.employeeId };
  const cashMain = f.cash ? requireMain(f.cash.usd, "AccountTransaction.amountDeltaMain").abs() : usd;
  const cashHeld = f.cash ?? h;
  // At one typed rate both sides are the same dollars; only a cent of rounding can differ.
  const gain = given ? usd.minus(cashMain) : cashMain.minus(usd);
  return [
    ...(given
      ? [...debit(advances, usd, h, employee), ...credit(cash, cashMain, cashHeld, cashTags)]
      : [...debit(cash, cashMain, cashHeld, cashTags), ...credit(advances, usd, h, employee)]),
    ...credit({ system: "realisedFx" }, gain, usdHeld(gain)),
  ];
}

/** Dr salaryAdvances, Cr cash. */
export function giveAdvance(f: AdvanceFacts): RuleEntry {
  return { date: f.date, sourceType: "SALARY_ADVANCE", sourceId: f.id, lines: advanceLines(f, true) };
}

/** Dr cash, Cr salaryAdvances, at the repayment's own rate. */
export function repayAdvance(f: AdvanceFacts): RuleEntry {
  return { date: f.date, sourceType: "ADVANCE_REPAYMENT", sourceId: f.id, lines: advanceLines(f, false) };
}
