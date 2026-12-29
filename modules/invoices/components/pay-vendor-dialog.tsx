"use client";

import { useDict } from "@/components/providers/i18n-provider";
import { MoneyDialog, type MoneyAccount } from "@/modules/banking/components/money-dialog";
import { payVendorAction } from "../actions";

/** We pay a supplier's invoice, from any account. */
export function PayVendorDialog({
  invoiceId,
  vendorId,
  remaining,
  currency,
  accounts,
}: {
  invoiceId: string;
  vendorId: string;
  remaining: string;
  currency: string;
  accounts: MoneyAccount[];
}) {
  const dict = useDict();
  const t = dict.purchases.payment;
  return (
    <MoneyDialog
      action={payVendorAction.bind(null, invoiceId, vendorId)}
      errors={dict.invoices.errors}
      trigger={dict.purchases.invoiceDetail.payVendor}
      title={t.title}
      submit={t.submit}
      success={t.success}
      currency={currency}
      accounts={accounts}
      amountLabel={t.amount}
      full={remaining}
      accountLabel={t.account}
      accountHint={t.accountHint}
      dateLabel={t.date}
      onlyWhenCrossing
    />
  );
}
