"use client";

import { useDict } from "@/components/providers/i18n-provider";
import { repayLoanAction } from "../actions";
import { MoneyDialog, type MoneyAccount } from "./money-dialog";

/** Pay back (part of) a loan. With no account it lowers the balance and moves no cash. */
export function LoanRepayDialog({
  loanId,
  currency,
  accounts,
}: {
  loanId: string;
  currency: string;
  accounts: MoneyAccount[];
}) {
  const dict = useDict();
  const t = dict.banking.loan.repay;
  return (
    <MoneyDialog
      action={repayLoanAction.bind(null, loanId)}
      errors={dict.banking.errors}
      trigger={t.trigger}
      title={t.title}
      submit={t.submit}
      success={t.success}
      currency={currency}
      accounts={accounts}
      amountLabel={t.amount}
      accountLabel={t.account}
      accountHint={t.accountHint}
      initialAccountId=""
      dateLabel={t.date}
    />
  );
}
