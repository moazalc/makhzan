"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { HandCoins } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { toast } from "@/components/ui/toast";
import { ErrorBanner } from "@/components/ui/error-banner";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { AmountField } from "@/components/ui/amount-field";
import {
  defaultPaymentAccountId,
  defaultPaymentRateType,
  paymentRatesNeedMethod,
} from "../payment-defaults";
import { PaymentMethodField, type PaymentRateType } from "./payment-method-field";
import { NoteField } from "@/components/ui/note-field";
import {
  PaymentPaperworkFields,
  usePaymentPaperwork,
} from "@/modules/banking/components/payment-paperwork";
import { RateField } from "@/components/ui/rate-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { formatMoney } from "@/lib/format";
import { fill } from "@/components/dashboard/format";
import { useI18n } from "@/components/providers/i18n-provider";
import { Select } from "@/components/ui/select";
import { registerPaymentAction, type DialogFormState } from "../actions";
import { accountOptionLabel } from "@/modules/banking/colors";

export type PaymentAccount = {
  id: string;
  ref: string;
  name: string;
  currency: string;
  color: string | null;
  /** CASH / CURRENT / SAVINGS — picks cash or transfer by default (Phase 1c). */
  type?: string;
};

// `remaining` pre-fills the amount so a single click settles the invoice in full.
//
// Accounts are NO LONGER pre-filtered to the invoice's currency (Phase 3.5): a
// USD invoice is payable from a dinar account, which is how this business
// actually settles. Picking a different-currency account reveals the rate field,
// and the difference between the rate the invoice was booked at and the rate the
// cash moves at is recorded as a realized FX gain or loss.
export function PaymentDialog({
  invoiceId,
  customerId,
  remaining,
  currency,
  accounts,
  dailyRates,
  dailyBankRate = null,
  canDiscount = false,
}: {
  invoiceId: string;
  customerId: string;
  remaining: string;
  /** The invoice's currency — what `remaining` is expressed in. */
  currency: string;
  accounts: PaymentAccount[];
  /** Today's rate per currency code, for prefilling. Null where none is on file. */
  dailyRates: Record<string, string | null>;
  /** Today's USD bank rate (مصرف), or null when none is entered today. */
  dailyBankRate?: string | null;
  /** May let the unpaid rest off as a late discount (`invoices:discount`). */
  canDiscount?: boolean;
}) {
  const dict = useDict();
  const { locale } = useI18n();
  const t = dict.invoices.payment;
  const action = registerPaymentAction.bind(null, invoiceId, customerId);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(remaining);
  const [accountId, setAccountId] = useState(() => defaultPaymentAccountId(accounts, currency));
  const accountCurrency = accounts.find((a) => a.id === accountId)?.currency ?? currency;
  // A USD debt paid in dinars asks cash or transfer instead of a rate.
  const needsMethod = paymentRatesNeedMethod(currency, accountCurrency);
  const methodFor = (id: string) => defaultPaymentRateType(accounts.find((a) => a.id === id)?.type);
  const [rateType, setRateType] = useState<PaymentRateType>(() => methodFor(accountId));
  // The rate that turns the INVOICE's currency into the ACCOUNT's, derived from
  // the two currencies' rates against base — which is all we store.
  const crossRate = (() => {
    if (accountCurrency === currency) return null;
    const from = dailyRates[currency];
    const to = dailyRates[accountCurrency];
    if (!from || !to || Number(to) === 0) return null;
    return String(Number(from) / Number(to));
  })();
  const [rate, setRate] = useState("");
  const [discountRest, setDiscountRest] = useState(false);
  // What this payment would leave open — the most a "rest is a discount" lets off.
  const rest = Math.round((Number(remaining) - (Number(amount) || 0)) * 100) / 100;
  const offerDiscount = canDiscount && rest > 0 && Number(amount) > 0;
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(action, {});
  const handled = useRef(false);
  const paperwork = usePaymentPaperwork();

  // Each open starts from the current remaining — an earlier partial payment in
  // this same session may have moved it since the dialog last closed.
  const handleOpenChange = (next: boolean) => {
    if (next) {
      setAmount(remaining);
      const initial = defaultPaymentAccountId(accounts, currency);
      setAccountId(initial);
      setRateType(methodFor(initial));
      setRate("");
      setDiscountRest(false);
    }
    setOpen(next);
  };

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      // The payment is saved; the bank slip (if one was picked) follows it.
      paperwork.afterPost(state.posted, (stored) => {
        setOpen(false);
        toast.success(t.success);
        if (!stored) toast.error(dict.attachments.uploadFailed);
      });
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, state.posted, t.success, paperwork, dict.attachments.uploadFailed]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.invoices.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger render={<Button size="sm" />}>
        <HandCoins />
        {dict.invoices.invoiceDetail.registerPayment}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          {formError && (
            <ErrorBanner>{formError}</ErrorBanner>
          )}

          <AmountField
            id="pay-amount"
            name="amount"
            label={`${t.amount} (${currency})`}
            full={remaining}
            value={amount}
            onValueChange={setAmount}
            error={err("amount")}
          />

          {offerDiscount && (
            <div className="space-y-1">
              <Label className="flex items-center gap-2.5 font-normal">
                <Checkbox
                  name="discountRest"
                  value="on"
                  checked={discountRest}
                  onCheckedChange={setDiscountRest}
                />
                {t.restIsDiscount}
              </Label>
              {discountRest && (
                <p className="text-xs text-muted-foreground">
                  {fill(t.restHint, { amount: formatMoney(rest, currency, locale) })}
                </p>
              )}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="pay-account">{t.account}</Label>
            <Select
              id="pay-account"
              name="accountId"
              value={accountId}
              onChange={(e) => {
                setAccountId(e.target.value);
                setRateType(methodFor(e.target.value));
                setRate("");
              }}
            >
              <option value="" disabled>
                —
              </option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {accountOptionLabel(a)}
                </option>
              ))}
            </Select>
            <p className="text-xs text-muted-foreground">{t.accountHint}</p>
            {err("accountId") && <p className="text-sm text-destructive">{err("accountId")}</p>}
          </div>

          {needsMethod && rateType === "BANK" && dailyBankRate && (
            // The bank rate this dialog showed; the server refuses a transfer
            // (BANK_RATE_CHANGED) if a newer one was entered since.
            <input type="hidden" name="shownRate" value={dailyBankRate} />
          )}
          {needsMethod ? (
            <PaymentMethodField
              id="pay-method"
              name="rateType"
              value={rateType}
              onValueChange={setRateType}
              amount={Number(amount) || 0}
              accountCurrency={accountCurrency}
              cashRate={crossRate}
              bankRate={dailyBankRate}
            />
          ) : (
            <RateField
              id="pay-rate"
              name="rate"
              from={currency}
              to={accountCurrency}
              amount={amount}
              dailyRate={crossRate}
              value={rate || crossRate || ""}
              onValueChange={setRate}
              error={err("rate")}
            />
          )}

          <div className="space-y-2">
            <Label htmlFor="pay-date">{t.date}</Label>
            <Input id="pay-date" name="date" type="date" />
          </div>

          <NoteField id="pay-note" />

          <PaymentPaperworkFields
            id="pay"
            file={paperwork.file}
            onPickFile={paperwork.setFile}
            disabled={pending || paperwork.uploading}
            error={err("externalRef")}
          />

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button
              type="submit"
              disabled={
                pending || paperwork.uploading || (needsMethod && rateType === "BANK" && !dailyBankRate)
              }
            >
              {t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
