"use client";

import { useDict } from "@/components/providers/i18n-provider";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { paySalaryAction } from "../actions";
import { MoneyDialog, type MoneyAccount } from "./money-dialog";

/** Pay a salary: what can be recovered of an advance first, the rest in cash. */
export function PaySalaryDialog({
  payslipId,
  currency,
  remaining,
  advanceOutstanding,
  accounts,
}: {
  payslipId: string;
  currency: string;
  remaining: string;
  advanceOutstanding: string;
  accounts: MoneyAccount[];
}) {
  const dict = useDict();
  const t = dict.banking.payslip.pay;
  const left = Number(remaining) || 0;
  const deduction = Math.min(left, Number(advanceOutstanding) || 0);
  const cash = Math.round((left - deduction) * 100) / 100;
  return (
    <MoneyDialog
      action={paySalaryAction.bind(null, payslipId)}
      errors={dict.banking.errors}
      trigger={t.trigger}
      title={t.title}
      submit={t.submit}
      success={t.success}
      currency={currency}
      accounts={accounts}
      amountLabel={t.amount}
      full={cash > 0 ? String(cash) : ""}
      accountLabel={t.account}
      dateLabel={t.date}
      extras={() => (
        <div className="space-y-2">
          <Label htmlFor="pay-deduction">{t.deduction}</Label>
          <Input
            id="pay-deduction"
            name="advanceDeduction"
            type="text"
            inputMode="decimal"
            className="text-end tabular-nums"
            autoComplete="off"
            defaultValue={deduction ? String(deduction) : ""}
          />
          <p className="text-xs text-muted-foreground">{t.deductionHint}</p>
        </div>
      )}
    />
  );
}
