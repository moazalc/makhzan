"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Banknote } from "lucide-react";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RateField } from "@/components/ui/rate-field";
import { useDailyRate } from "@/components/providers/rates-provider";
import { NoteField } from "@/components/ui/note-field";
import {
  PaymentPaperworkFields,
  usePaymentPaperwork,
} from "@/modules/banking/components/payment-paperwork";
import { Select } from "@/components/ui/select";
import { refundCreditNoteAction, type DialogFormState } from "../actions";
import { accountOptionLabel } from "@/modules/banking/colors";

export type RefundAccount = { id: string; name: string; currency: string; color: string | null };

// Settle cash against a validated credit note, either direction. What is owed is
// in the note's currency; an account in another asks for the day's rate.
// `refundable` is the credit still outstanding: it prefills and bounds the amount.
//
// On a SALE note the cash goes OUT to the customer; on a PURCHASE note it comes
// IN from the vendor. Only the wording changes here — the service reads the
// note's own direction and picks the signs.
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
  /**
   * Earliest day this refund may be dated — the credit note's own date, or a
   * later payment on the invoice it credits. The service rejects anything below
   * it; `min` greys those days out in the picker so nobody has to be told.
   */
  minDate?: string | null;
  accounts: RefundAccount[];
  isPurchase?: boolean;
}) {
  const dict = useDict();
  const t = dict.invoices.creditNote;
  const action = refundCreditNoteAction.bind(null, creditNoteId);
  const [open, setOpen] = useState(false);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [amount, setAmount] = useState(refundable);
  const [date, setDate] = useState("");
  const [rate, setRate] = useState("");
  const accountCurrency = accounts.find((a) => a.id === accountId)?.currency ?? currency;
  const daily = useDailyRate(currency, accountCurrency, date);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(action, {});
  const handled = useRef(false);
  const paperwork = usePaymentPaperwork();

  // Each open starts from what's currently refundable — an earlier partial
  // refund in this session may have moved it since the dialog last closed.
  const handleOpenChange = (next: boolean) => {
    if (next) {
      setAmount(refundable);
      setDate("");
      setRate("");
    }
    setOpen(next);
  };

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      // The payment is saved; the bank slip (if one was picked) follows it.
      paperwork.afterPost(state.posted, (stored) => {
        setOpen(false);
        toast.success(t.refundSuccess);
        if (!stored) toast.error(dict.attachments.uploadFailed);
      });
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, state.posted, t.refundSuccess, paperwork, dict.attachments.uploadFailed]);

  const err = (field: string) => {
    const [code, detail] = state.errors?.[field] ?? [];
    if (!code) return undefined;
    const message = (dict.invoices.errors as Record<string, string>)[code] ?? code;
    // One error carries the day it wanted alongside its code, because naming it
    // is the whole difference between "too early" and something the reader can
    // act on — the blocking payment usually sits on another document.
    return detail ? message.replace("{date}", detail) : message;
  };
  const formError = err("_form");

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger render={<Button size="sm" />}>
        <Banknote />
        {t.refund}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isPurchase ? t.refundTitlePurchase : t.refundTitle}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {isPurchase ? t.refundHintPurchase : t.refundHint}
          </p>

          {formError && (
            <ErrorBanner>{formError}</ErrorBanner>
          )}

          <AmountField
            id="rf-amount"
            name="amount"
            label={`${t.refundAmount} (${currency})`}
            full={refundable}
            value={amount}
            onValueChange={setAmount}
            error={err("amount")}
          />

          <div className="space-y-2">
            <Label htmlFor="rf-account">
              {isPurchase ? t.refundAccountIn : t.refundAccount}
            </Label>
            <Select
              id="rf-account"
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
            {err("accountId") && <p className="text-sm text-destructive">{err("accountId")}</p>}
          </div>

          <RateField
            id="rf-rate"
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
            <Label htmlFor="rf-date">{t.refundDate}</Label>
            <Input
              id="rf-date"
              name="date"
              type="date"
              min={minDate ?? undefined}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>

          <NoteField id="rf-note" />

          <PaymentPaperworkFields
            id="rf"
            file={paperwork.file}
            onPickFile={paperwork.setFile}
            disabled={pending || paperwork.uploading}
            error={err("externalRef")}
          />

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending || paperwork.uploading || accounts.length === 0}>
              {t.refundSubmit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
