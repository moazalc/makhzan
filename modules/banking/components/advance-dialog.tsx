"use client";

import { HandCoins, Undo2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { createAdvanceAction, createAdvanceRepaymentAction } from "../actions";
import { MoneyDialog, type MoneyAccount } from "./money-dialog";

/** "give": a new advance, cash out. "repay": the employee hands cash back. */
export function AdvanceDialog({
  employeeId,
  currency,
  accounts,
  mode,
}: {
  employeeId: string;
  currency: string;
  accounts: MoneyAccount[];
  mode: "give" | "repay";
}) {
  const dict = useDict();
  const t = dict.banking.advance;
  const give = mode === "give";
  return (
    <MoneyDialog
      action={give ? createAdvanceAction : createAdvanceRepaymentAction}
      errors={dict.banking.errors}
      icon={give ? HandCoins : Undo2}
      triggerVariant={give ? "default" : "outline"}
      trigger={t[mode].trigger}
      title={t[mode].title}
      submit={t[mode].submit}
      success={t[mode].success}
      currency={currency}
      accounts={accounts}
      amountLabel={t.amount}
      accountLabel={t.account}
      dateLabel={t.date}
      extras={() => <input type="hidden" name="employeeId" value={employeeId} />}
    />
  );
}
