"use client";

import { Banknote } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { MoneyDialog, type MoneyAccount } from "@/modules/banking/components/money-dialog";
import { refundCreditNoteAction } from "../actions";

/**
 * Cash against a validated return: out to a customer, or in from a supplier.
 * Only the wording differs here; the service reads the note's own direction.
 */
export function RefundCreditNoteDialog({
  creditNoteId,
  currency,
  refundable,
  minDate,
  accounts,
  isPurchase = false,
}: {
  creditNoteId: string;
  currency: string;
  refundable: string;
  /** The earliest day the service accepts: the return's, or a later payment's. */
  minDate?: string | null;
  accounts: MoneyAccount[];
  isPurchase?: boolean;
}) {
  const dict = useDict();
  const t = dict.invoices.creditNote;
  return (
    <MoneyDialog
      action={refundCreditNoteAction.bind(null, creditNoteId)}
      errors={dict.invoices.errors}
      icon={Banknote}
      trigger={t.refund}
      title={isPurchase ? t.refundTitlePurchase : t.refundTitle}
      hint={isPurchase ? t.refundHintPurchase : t.refundHint}
      submit={t.refundSubmit}
      success={t.refundSuccess}
      currency={currency}
      accounts={accounts}
      amountLabel={t.refundAmount}
      full={refundable}
      accountLabel={isPurchase ? t.refundAccountIn : t.refundAccount}
      dateLabel={t.refundDate}
      minDate={minDate}
      onlyWhenCrossing
    />
  );
}
