import type { Currency, Prisma } from "@/lib/generated/prisma/client";
import { clearedUsd, credit, currencyPerUsd, debit, requireUsd, usdHeld } from "./lines";
import { RuleError, type RuleEntry } from "./types";

export type ExpenseFacts = {
  /** Expense.id */
  expenseId: string;
  /** Expense.date */
  date: Date;
  /** Expense.categoryId */
  categoryId: string;
  /** Expense.amount */
  amount: Prisma.Decimal;
  /** Expense.currency */
  currency: Currency;
  /** Expense.exchangeRate */
  exchangeRate: Prisma.Decimal;
  /** Expense.usdRate */
  usdRate: Prisma.Decimal | null;
  /** Expense.amountUsd */
  amountUsd: Prisma.Decimal | null;
};

/** An expense counts when it is recorded, paid or not. Dr its category, Cr expensesToPay. */
export function recordExpense(f: ExpenseFacts): RuleEntry {
  const usd = requireUsd(f.amountUsd, "Expense.amountUsd");
  const held = { amount: f.amount, currency: f.currency, rate: currencyPerUsd(f.currency, f.exchangeRate, f.usdRate) };
  return {
    date: f.date,
    sourceType: "EXPENSE",
    sourceId: f.expenseId,
    lines: [
      ...debit({ expense: f.categoryId }, usd, usdHeld(usd)),
      ...credit({ system: "expensesToPay" }, usd, held),
    ],
  };
}

export type ExpensePaymentFacts = {
  /** AccountTransaction.id */
  cashTxnId: string;
  /** AccountTransaction.valueDate */
  date: Date;
  /** The expense being paid, as recorded */
  expense: Omit<ExpenseFacts, "expenseId" | "date" | "categoryId">;
  /** AccountTransaction.settledAmount, expense currency */
  settledAmount: Prisma.Decimal | null;
  /** Sum of settledAmount over the expense's earlier payments (by createdAt, then id) */
  settledBefore: Prisma.Decimal;
  /** AccountTransaction.accountId */
  bankAccountId: string;
  /** BankAccount.currency */
  accountCurrency: Currency;
  /** AccountTransaction.amountDelta (< 0) */
  cashAmount: Prisma.Decimal;
  /** AccountTransaction.exchangeRate */
  cashExchangeRate: Prisma.Decimal;
  /** AccountTransaction.usdRate */
  cashUsdRate: Prisma.Decimal | null;
  /** AccountTransaction.amountDeltaUsd */
  cashUsd: Prisma.Decimal | null;
};

/**
 * Dr expensesToPay at the USD the expense was booked at, Cr cash at its own
 * USD. Part payments clear along a cumulative curve, so they add up to what
 * was booked; the gap to the cash is realised FX.
 */
export function payExpense(f: ExpensePaymentFacts): RuleEntry {
  const x = f.expense;
  const bookedUsd = requireUsd(x.amountUsd, "Expense.amountUsd");
  const settled = requireUsd(f.settledAmount, "AccountTransaction.settledAmount");
  const cashUsd = requireUsd(f.cashUsd, "AccountTransaction.amountDeltaUsd").abs();
  if (!f.cashAmount.lt(0)) throw new RuleError("INVALID_FACTS", "an expense payment must take money out");

  const owedUsd = clearedUsd(bookedUsd, x.amount, f.settledBefore, settled);
  const gap = owedUsd.minus(cashUsd);
  return {
    date: f.date,
    sourceType: "EXPENSE_PAYMENT",
    sourceId: f.cashTxnId,
    lines: [
      ...debit({ system: "expensesToPay" }, owedUsd, {
        amount: settled,
        currency: x.currency,
        rate: currencyPerUsd(x.currency, x.exchangeRate, x.usdRate),
      }),
      ...credit(
        { cash: f.bankAccountId },
        cashUsd,
        {
          amount: f.cashAmount,
          currency: f.accountCurrency,
          rate: currencyPerUsd(f.accountCurrency, f.cashExchangeRate, f.cashUsdRate),
        },
        { bankAccountId: f.bankAccountId },
      ),
      ...credit({ system: "realisedFx" }, gap, usdHeld(gap)),
    ],
  };
}
