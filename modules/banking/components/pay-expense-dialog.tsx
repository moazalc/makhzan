"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NoteField } from "@/components/ui/note-field";
import { PaymentPaperworkFields, usePaymentPaperwork } from "./payment-paperwork";
import { RateField } from "@/components/ui/rate-field";
import { Select } from "@/components/ui/select";
import { payExpenseAction, type DialogFormState } from "../actions";
import type { AccountOption } from "./transfer-form";
import { accountOptionLabel } from "@/modules/banking/colors";

// `accounts` are ALL active accounts (any currency). `amount` is entered in the
// expense's currency; paying from a different-currency account reveals a manual
// rate and previews the cash that will actually leave that account.
export function PayExpenseDialog({
  expenseId,
  accountId,
  expenseCurrency,
  remaining,
  accounts,
  dailyRates,
}: {
  expenseId: string;
  accountId: string | null;
  expenseCurrency: string;
  remaining: string;
  accounts: AccountOption[];
  dailyRates: Record<string, string | null>;
}) {
  const dict = useDict();
  const t = dict.banking.expense.pay;
  const action = payExpenseAction.bind(null, expenseId);
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(action, {});
  const handled = useRef(false);
  const paperwork = usePaymentPaperwork();

  const [selectedId, setSelectedId] = useState(accountId ?? "");
  const [amount, setAmount] = useState(remaining);
  const [rate, setRate] = useState("");

  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  // Fall back to the expense's own currency so RateField renders nothing until a
  // genuinely different account is picked.
  const selCurrency = byId.get(selectedId)?.currency ?? expenseCurrency;

  // Expense currency → account currency, via each one's rate against base.
  const crossRate = (() => {
    if (selCurrency === expenseCurrency) return null;
    const from = dailyRates[expenseCurrency];
    const to = dailyRates[selCurrency];
    if (!from || !to || Number(to) === 0) return null;
    return String(Number(from) / Number(to));
  })();

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      // The payment is saved; the bank slip (if one was picked) follows it.
      paperwork.afterPost(state.posted ? [state.posted] : undefined, (stored) => {
        setOpen(false);
        toast.success(t.success);
        if (!stored) toast.error(dict.attachments.uploadFailed);
      });
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, state.posted, t.success, paperwork, dict.attachments.uploadFailed]);

  // Start each open from the current remaining/account (a prior partial payment
  // may have changed both since the last time the dialog was opened).
  const handleOpenChange = (next: boolean) => {
    if (next) {
      setAmount(remaining);
      setRate("");
      setSelectedId(accountId ?? "");
    }
    setOpen(next);
  };

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.banking.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger render={<Button size="sm" />}>
        <HandCoins />
        {dict.banking.expense.rowActions.pay}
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
            label={`${t.amount} (${expenseCurrency})`}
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
              value={selectedId}
              onChange={(e) => {
                setSelectedId(e.target.value);
                setRate("");
              }}
            >
              <option value="">—</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {accountOptionLabel(a)}
                </option>
              ))}
            </Select>
            <p className="text-xs text-muted-foreground">{t.accountHint}</p>
          </div>

          <RateField
            id="pay-rate"
            name="rate"
            from={expenseCurrency}
            to={selCurrency}
            amount={amount}
            dailyRate={crossRate}
            value={rate || crossRate || ""}
            onValueChange={setRate}
            error={err("rate")}
          />

          <div className="space-y-2">
            <Label htmlFor="pay-date">{t.date}</Label>
            <Input id="pay-date" name="date" type="date" />
          </div>

          <NoteField id="pe-note" />

          <PaymentPaperworkFields
            id="pe"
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
