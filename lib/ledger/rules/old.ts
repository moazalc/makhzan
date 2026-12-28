import type { Currency, Prisma } from "@/lib/generated/prisma/client";
import { credit, currencyPerMain, debit, requireMain, usdHeld, usdOf } from "./lines";
import { debitDelta, partyLine, type PartyMove } from "./party";
import type { RuleEntry } from "./types";

// Rows only older code wrote, booked for the history replay (books 2d,
// Decision 14). Nothing live produces them.

export type OldSalaryCashFacts = {
  /** AccountTransaction.id: a SALARY row with no SalaryPayment behind it */
  cashTxnId: string;
  /** AccountTransaction.valueDate */
  date: Date;
  /** AccountTransaction.accountId */
  bankAccountId: string;
  /** BankAccount.currency */
  currency: Currency;
  /** AccountTransaction.amountDelta (< 0) */
  amountDelta: Prisma.Decimal;
  /** AccountTransaction.exchangeRate */
  exchangeRate: Prisma.Decimal;
  /** AccountTransaction.usdRate */
  usdRate: Prisma.Decimal | null;
  /** AccountTransaction.amountDeltaMain */
  amountDeltaMain: Prisma.Decimal | null;
};

/** A salary paid before payslips existed: Dr salaries, Cr cash at the row's USD. */
export function oldSalaryCash(f: OldSalaryCashFacts): RuleEntry {
  const usd = requireMain(f.amountDeltaMain, "AccountTransaction.amountDeltaMain").abs();
  const held = { amount: f.amountDelta, currency: f.currency, rate: currencyPerMain(f.currency, f.exchangeRate, f.usdRate) };
  return {
    date: f.date,
    sourceType: "OLD_SALARY_CASH",
    sourceId: f.cashTxnId,
    lines: [
      ...debit({ system: "salaries" }, usd, usdHeld(usd)),
      ...credit({ cash: f.bankAccountId }, usd, held, { bankAccountId: f.bankAccountId }),
    ],
  };
}

export type OldExpenseCreditFacts = {
  /** CreditEntry.id: an ACCRUED row with sourceType EXPENSE */
  creditEntryId: string;
  /** CreditEntry.valueDate */
  date: Date;
  /** Expense.categoryId of the row's sourceId; null when that expense is gone */
  categoryId: string | null;
  /** The row itself */
  move: PartyMove;
  /** CreditEntry.currency */
  currency: Currency;
  /** CreditEntry.exchangeRate */
  exchangeRate: Prisma.Decimal;
  /** CreditEntry.usdRate */
  usdRate: Prisma.Decimal | null;
};

/** An expense bought on credit by the older flow: Dr its category (else debtAdjustments), Cr the party. */
export function oldExpenseCredit(f: OldExpenseCreditFacts): RuleEntry {
  const usd = usdOf(f.move.amountDelta.abs(), f.currency, f.exchangeRate, f.usdRate);
  const rate = currencyPerMain(f.currency, f.exchangeRate, f.usdRate);
  const other = f.categoryId ? { expense: f.categoryId } : ({ system: "debtAdjustments" } as const);
  const otherSide = debitDelta(f.move).isNegative() ? debit : credit;
  return {
    date: f.date,
    sourceType: "OLD_EXPENSE_CREDIT",
    sourceId: f.creditEntryId,
    lines: [...partyLine(f.move, usd, f.currency, rate), ...otherSide(other, usd, usdHeld(usd))],
  };
}
