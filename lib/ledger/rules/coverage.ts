import type { AccountTxnType, CreditEntryType } from "@/lib/generated/prisma/enums";

// Which journal entries book each kind of money row. 2d's checks read this, and
// a new enum value fails the build until someone decides how it is booked.

export type JournalSource =
  | "INVOICE"
  | "INVOICE_DISCOUNT"
  | "PAYMENT"
  | "CREDIT_NOTE"
  | "CREDIT_NOTE_REFUND"
  | "LANDED_COST_PAYMENT"
  | "EXPENSE_PAYMENT"
  | "SALARY_PAYMENT"
  | "SALARY_ADVANCE"
  | "ADVANCE_REPAYMENT"
  | "LOAN"
  | "LOAN_REPAYMENT"
  | "BANK_TRANSFER"
  | "MANUAL_CASH"
  | "PARTY_ENTRY"
  | "PARTY_SETTLEMENT";

export const CASH_SOURCES: Record<AccountTxnType, readonly JournalSource[]> = {
  OPENING: ["MANUAL_CASH"],
  ADJUSTMENT: ["MANUAL_CASH"],
  MANUAL_IN: ["MANUAL_CASH"],
  MANUAL_OUT: ["MANUAL_CASH"],
  OWNER_IN: ["MANUAL_CASH"],
  OWNER_OUT: ["MANUAL_CASH"],
  TRANSFER_IN: ["BANK_TRANSFER"],
  TRANSFER_OUT: ["BANK_TRANSFER"],
  EXPENSE: ["EXPENSE_PAYMENT"],
  SALARY: ["SALARY_PAYMENT"],
  ADVANCE_OUT: ["SALARY_ADVANCE"],
  ADVANCE_IN: ["ADVANCE_REPAYMENT"],
  LOAN_OUT: ["LOAN", "LOAN_REPAYMENT"],
  LOAN_IN: ["LOAN", "LOAN_REPAYMENT"],
  INVOICE_PAYMENT_IN: ["PAYMENT"],
  INVOICE_PAYMENT_OUT: ["PAYMENT"],
  LANDED_COST: ["LANDED_COST_PAYMENT"],
  REFUND_OUT: ["CREDIT_NOTE_REFUND"],
  REFUND_IN: ["CREDIT_NOTE_REFUND"],
};

export const CREDIT_SOURCES: Record<CreditEntryType, readonly JournalSource[]> = {
  OPENING: ["PARTY_ENTRY"],
  LOAN_GIVEN: ["LOAN"],
  LOAN_REPAID: ["LOAN_REPAYMENT"],
  ACCRUED: ["INVOICE", "LANDED_COST_PAYMENT"],
  SETTLEMENT: ["PAYMENT", "CREDIT_NOTE_REFUND", "MANUAL_CASH"],
  ADJUSTMENT: ["CREDIT_NOTE", "PARTY_ENTRY", "LOAN"],
  PARTY_SETTLEMENT: ["PARTY_SETTLEMENT"],
  DISCOUNT: ["INVOICE_DISCOUNT"],
};
