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
import { defaultPaymentAccountId } from "../payment-defaults";
import { useDailyRate } from "@/components/providers/rates-provider";
import { RateField } from "@/components/ui/rate-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NoteField } from "@/components/ui/note-field";
import {
  PaymentPaperworkFields,
  usePaymentPaperwork,
} from "@/modules/banking/components/payment-paperwork";
import { Select } from "@/components/ui/select";
import { payVendorAction, type DialogFormState } from "../actions";
import { accountOptionLabel } from "@/modules/banking/colors";

export type PaymentAccount = {
  id: string;
  ref: string;
  name: string;
  currency: string;
  color: string | null;
};

// Mirror of PaymentDialog for the buy side — money leaves the account. Since
// Phase 3.5 accounts are NOT pre-filtered to the invoice currency: a USD vendor
// bill is payable from a dinar account, with the rate captured below and the
// difference against the booked rate recorded as a realized FX gain or loss.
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
  /** The invoice's currency — what `remaining` is expressed in. */
  currency: string;
  accounts: PaymentAccount[];
}) {
  const dict = useDict();
  const t = dict.purchases.payment;
  const action = payVendorAction.bind(null, invoiceId, vendorId);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(remaining);
  const [accountId, setAccountId] = useState(() => defaultPaymentAccountId(accounts, currency));
  const accountCurrency = accounts.find((a) => a.id === accountId)?.currency ?? currency;
  const [date, setDate] = useState("");
  const daily = useDailyRate(currency, accountCurrency, date);
  const [rate, setRate] = useState("");
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(action, {});
  const handled = useRef(false);
  const paperwork = usePaymentPaperwork();

  // Each open starts from the current remaining — an earlier partial payment in
  // this same session may have moved it since the dialog last closed.
  const handleOpenChange = (next: boolean) => {
    if (next) {
      setAmount(remaining);
      setAccountId(defaultPaymentAccountId(accounts, currency));
      setRate("");
      setDate("");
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
        {dict.purchases.invoiceDetail.payVendor}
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

          <div className="space-y-2">
            <Label htmlFor="pay-account">{t.account}</Label>
            <Select
              id="pay-account"
              name="accountId"
              value={accountId}
              onChange={(e) => {
                setAccountId(e.target.value);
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

          <RateField
            id="pay-rate"
            name="rate"
            from={currency}
            to={accountCurrency}
            amount={amount}
            dailyRate={daily?.rate ?? null}
            since={daily?.since}
            bankRate={daily?.bank}
            value={rate || daily?.rate || ""}
            onValueChange={setRate}
            error={err("rate")}
          />

          <div className="space-y-2">
            <Label htmlFor="pay-date">{t.date}</Label>
            <Input
              id="pay-date"
              name="date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>

          <NoteField id="pv-note" />

          <PaymentPaperworkFields
            id="pv"
            file={paperwork.file}
            onPickFile={paperwork.setFile}
            disabled={pending || paperwork.uploading}
            error={err("externalRef")}
          />

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending || paperwork.uploading}>
              {t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
