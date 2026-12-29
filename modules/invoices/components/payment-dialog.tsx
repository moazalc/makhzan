"use client";

import { useEffect, useState } from "react";
import { useDict, useI18n } from "@/components/providers/i18n-provider";
import { fill } from "@/components/dashboard/format";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { formatMoney } from "@/lib/format";
import { MoneyDialog, type MoneyAccount } from "@/modules/banking/components/money-dialog";
import { registerPaymentAction } from "../actions";

/** A customer pays an invoice, from any account: the gap between the invoice's rate and this one is exchange gain or loss. */
export function PaymentDialog({
  invoiceId,
  customerId,
  remaining,
  currency,
  accounts,
  canDiscount = false,
}: {
  invoiceId: string;
  customerId: string;
  remaining: string;
  currency: string;
  accounts: MoneyAccount[];
  /** May let the unpaid rest off as a late discount (`invoices:discount`). */
  canDiscount?: boolean;
}) {
  const dict = useDict();
  const t = dict.invoices.payment;
  return (
    <MoneyDialog
      action={registerPaymentAction.bind(null, invoiceId, customerId)}
      errors={dict.invoices.errors}
      trigger={dict.invoices.invoiceDetail.registerPayment}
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
      extras={(amount, block) => (
        <TheRest
          rest={Math.round((Number(remaining) - (Number(amount) || 0)) * 100) / 100}
          offerDiscount={canDiscount && Number(amount) > 0}
          currency={currency}
          block={block}
        />
      )}
    />
  );
}

/** Paid less: is the rest a discount? Paid more: is the extra to be kept as credit? */
function TheRest({
  rest,
  offerDiscount,
  currency,
  block,
}: {
  rest: number;
  offerDiscount: boolean;
  currency: string;
  block: (blocked: boolean) => void;
}) {
  const { dict, locale } = useI18n();
  const t = dict.invoices.payment;
  const [discount, setDiscount] = useState(false);
  const [keep, setKeep] = useState(false);
  const mustKeep = rest < 0 && !keep;
  useEffect(() => block(mustKeep), [block, mustKeep]);

  if (rest > 0 && offerDiscount) {
    return (
      <div className="space-y-1">
        <Label className="flex items-center gap-2.5 font-normal">
          <Checkbox name="discountRest" value="on" checked={discount} onCheckedChange={setDiscount} />
          {t.restIsDiscount}
        </Label>
        {discount && (
          <p className="text-xs text-muted-foreground">
            {fill(t.restHint, { amount: formatMoney(rest, currency, locale) })}
          </p>
        )}
      </div>
    );
  }
  if (rest < 0) {
    return (
      <div className="space-y-1">
        <Label className="flex items-center gap-2.5 font-normal">
          <Checkbox name="keepRest" value="on" checked={keep} onCheckedChange={setKeep} />
          {fill(t.keepRest, { amount: formatMoney(-rest, currency, locale) })}
        </Label>
        {!keep && <p className="text-xs text-muted-foreground">{t.keepRestHint}</p>}
      </div>
    );
  }
  return null;
}
