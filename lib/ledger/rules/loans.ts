import type { CreditDirection, Currency, Prisma } from "@/lib/generated/prisma/client";
import { clearedMain, credit, currencyPerMain, debit, requireMain, usdHeld } from "./lines";
import type { RuleEntry } from "./types";

export type LoanFacts = {
  /** Loan.id */
  loanId: string;
  /** Loan.date */
  date: Date;
  /** Loan.counterpartyId */
  counterpartyId: string;
  /** Loan.direction: RECEIVABLE = we lent, PAYABLE = we borrowed */
  direction: CreditDirection;
  /** Loan.currency */
  currency: Currency;
  /** Loan.principal */
  principal: Prisma.Decimal;
  /** Loan.principalMain */
  principalMain: Prisma.Decimal | null;
  /** Loan.exchangeRate */
  exchangeRate: Prisma.Decimal;
  /** Loan.usdRate */
  usdRate: Prisma.Decimal | null;
  /** Loan.accountId; null for a loan that predates the system */
  bankAccountId: string | null;
};

/**
 * Lent: Dr loansGiven, Cr cash. Borrowed: Dr cash, Cr loansTaken. A loan with
 * no cash account is an old one being brought in, so openingBalances stands in
 * for the cash.
 */
export function giveLoan(f: LoanFacts): RuleEntry {
  const usd = requireMain(f.principalMain, "Loan.principalMain");
  const held = {
    amount: f.principal,
    currency: f.currency,
    rate: currencyPerMain(f.currency, f.exchangeRate, f.usdRate),
  };
  const party = { counterpartyId: f.counterpartyId };
  const other = (side: typeof debit) =>
    f.bankAccountId === null
      ? side({ system: "openingBalances" }, usd, usdHeld(usd))
      : side({ cash: f.bankAccountId }, usd, held, { bankAccountId: f.bankAccountId });
  const lines =
    f.direction === "RECEIVABLE"
      ? [...debit({ system: "loansGiven" }, usd, held, party), ...other(credit)]
      : [...other(debit), ...credit({ system: "loansTaken" }, usd, held, party)];
  return { date: f.date, sourceType: "LOAN", sourceId: f.loanId, lines };
}

export type LoanRepaymentFacts = {
  /** CreditEntry.id */
  creditEntryId: string;
  /** CreditEntry.valueDate */
  date: Date;
  /** The loan being repaid, as recorded */
  loan: Omit<LoanFacts, "loanId" | "date" | "bankAccountId">;
  /** |CreditEntry.amountDelta|, loan currency */
  amount: Prisma.Decimal;
  /** Sum of |amountDelta| over the loan's earlier LOAN_REPAID entries (by createdAt, then id) */
  repaidBefore: Prisma.Decimal;
  /** The AccountTransaction behind CreditEntry.cashTxnId; null when no account was chosen */
  cash: {
    /** AccountTransaction.accountId */
    bankAccountId: string;
    /** BankAccount.currency */
    currency: Currency;
    /** AccountTransaction.amountDelta, absolute value */
    amount: Prisma.Decimal;
    /** AccountTransaction.amountDeltaMain */
    usd: Prisma.Decimal | null;
    /** AccountTransaction.exchangeRate */
    exchangeRate: Prisma.Decimal;
    /** AccountTransaction.usdRate */
    usdRate: Prisma.Decimal | null;
  } | null;
};

/**
 * The loan clears at the USD it was booked at, cash moves at its own, and the
 * gap is realised FX. With no cash the debt was dropped: debtAdjustments takes
 * the whole of it.
 */
export function repayLoan(f: LoanRepaymentFacts): RuleEntry {
  const { loan, cash } = f;
  const lent = loan.direction === "RECEIVABLE";
  const bookedMain = requireMain(loan.principalMain, "Loan.principalMain");
  const loanMain = clearedMain(bookedMain, loan.principal, f.repaidBefore, f.amount);
  const loanHeld = {
    amount: f.amount,
    currency: loan.currency,
    rate: currencyPerMain(loan.currency, loan.exchangeRate, loan.usdRate),
  };
  const party = { counterpartyId: loan.counterpartyId };
  const otherMain = cash === null ? loanMain : requireMain(cash.usd, "AccountTransaction.amountDeltaMain").abs();
  const other = (side: typeof debit) =>
    cash === null
      ? side({ system: "debtAdjustments" }, otherMain, usdHeld(otherMain))
      : side(
          { cash: cash.bankAccountId },
          otherMain,
          {
            amount: cash.amount,
            currency: cash.currency,
            rate: currencyPerMain(cash.currency, cash.exchangeRate, cash.usdRate),
          },
          { bankAccountId: cash.bankAccountId },
        );
  // What came in (or was owed) beyond what went out: a gain.
  const gain = lent ? otherMain.minus(loanMain) : loanMain.minus(otherMain);
  const lines = lent
    ? [...other(debit), ...credit({ system: "loansGiven" }, loanMain, loanHeld, party)]
    : [...debit({ system: "loansTaken" }, loanMain, loanHeld, party), ...other(credit)];
  lines.push(...credit({ system: "realisedFx" }, gain, usdHeld(gain)));
  return { date: f.date, sourceType: "LOAN_REPAYMENT", sourceId: f.creditEntryId, lines };
}
