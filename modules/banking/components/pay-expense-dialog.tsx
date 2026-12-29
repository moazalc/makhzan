"use client";

import { useDict } from "@/components/providers/i18n-provider";
import { payExpenseAction } from "../actions";
import { MoneyDialog, type MoneyAccount } from "./money-dialog";

/** Pay (part of) an expense, from its own account or any other. */
export function PayExpenseDialog({
  expenseId,
  accountId,
  expenseCurrency,
  remaining,
  accounts,
}: {
  expenseId: string;
  accountId: string | null;
  expenseCurrency: string;
  remaining: string;
  accounts: MoneyAccount[];
}) {
  const dict = useDict();
  const t = dict.banking.expense.pay;
  return (
    <MoneyDialog
      action={payExpenseAction.bind(null, expenseId)}
      errors={dict.banking.errors}
      trigger={dict.banking.expense.rowActions.pay}
      title={t.title}
      submit={t.submit}
      success={t.success}
      currency={expenseCurrency}
      accounts={accounts}
      amountLabel={t.amount}
      full={remaining}
      accountLabel={t.account}
      accountHint={t.accountHint}
      initialAccountId={accountId ?? undefined}
      dateLabel={t.date}
    />
  );
}
