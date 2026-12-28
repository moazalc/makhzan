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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NoteField } from "@/components/ui/note-field";
import { DealRateField } from "@/components/ui/deal-rate-field";
import { Select } from "@/components/ui/select";
import { paySalaryAction, type DialogFormState } from "../actions";
import type { AccountOption } from "./transfer-form";
import { accountOptionLabel } from "@/modules/banking/colors";

// `remaining` and `advanceOutstanding` are decimal strings; the deduction
// defaults to whatever can be recovered now, and the cash amount to the rest.
export function PaySalaryDialog({
  payslipId,
  currency,
  remaining,
  advanceOutstanding,
  accounts,
}: {
  payslipId: string;
  /** The payslip's. Any account can pay it, at the rate typed. */
  currency: string;
  remaining: string;
  advanceOutstanding: string;
  accounts: AccountOption[];
}) {
  const dict = useDict();
  const t = dict.banking.payslip.pay;
  const action = paySalaryAction.bind(null, payslipId);
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(action, {});
  const rem = Number(remaining) || 0;
  const adv = Number(advanceOutstanding) || 0;
  const defaultDeduction = Math.min(rem, adv);
  const defaultAmount = Math.max(rem - defaultDeduction, 0);
  const [accountId, setAccountId] = useState("");
  const [amount, setAmount] = useState(defaultAmount ? String(defaultAmount) : "");
  const [date, setDate] = useState("");
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.success);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.success]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.banking.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        <HandCoins />
        {t.trigger}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          {formError && (
            <ErrorBanner>{formError}</ErrorBanner>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="pay-amount">{`${t.amount} (${currency})`}</Label>
              <Input
                id="pay-amount"
                name="amount"
                type="text"
                inputMode="decimal"
                className="text-end tabular-nums"
                autoComplete="off"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              {err("amount") && <p className="text-sm text-destructive">{err("amount")}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="pay-deduction">{t.deduction}</Label>
              <Input
                id="pay-deduction"
                name="advanceDeduction"
                type="text"
                inputMode="decimal"
                className="text-end tabular-nums"
                autoComplete="off"
                defaultValue={defaultDeduction ? String(defaultDeduction) : ""}
              />
              <p className="text-xs text-muted-foreground">{t.deductionHint}</p>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="pay-account">{t.account}</Label>
            <Select id="pay-account" name="accountId" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">—</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {accountOptionLabel(a)}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="pay-date">{t.date}</Label>
            <Input id="pay-date" name="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>

          <DealRateField
            id="pay-rate"
            currency={currency}
            accountCurrency={accounts.find((a) => a.id === accountId)?.currency ?? currency}
            amount={amount}
            date={date}
            error={err("rate")}
          />

          <NoteField id="ps-note" />

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
