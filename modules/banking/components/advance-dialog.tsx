"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { HandCoins, Undo2 } from "lucide-react";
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
import { DealRateField } from "@/components/ui/deal-rate-field";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { createAdvanceAction, createAdvanceRepaymentAction, type DialogFormState } from "../actions";
import type { AccountOption } from "./transfer-form";
import { accountOptionLabel } from "@/modules/banking/colors";

// mode "give" = new advance (cash out); "repay" = direct cash repayment (cash in).
export function AdvanceDialog({
  employeeId,
  currency,
  accounts,
  mode,
}: {
  employeeId: string;
  /** The employee's: what the advance is in, whichever account it moves through. */
  currency: string;
  accounts: AccountOption[];
  mode: "give" | "repay";
}) {
  const dict = useDict();
  const t = dict.banking.advance;
  const m = mode === "give" ? t.give : t.repay;
  const action = mode === "give" ? createAdvanceAction : createAdvanceRepaymentAction;
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(action, {});
  const [accountId, setAccountId] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(m.success);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, m.success]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.banking.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant={mode === "give" ? "default" : "outline"} />}>
        {mode === "give" ? <HandCoins /> : <Undo2 />}
        {m.trigger}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.title}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          <input type="hidden" name="employeeId" value={employeeId} />
          {formError && (
            <ErrorBanner>{formError}</ErrorBanner>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="adv-amount">{`${t.amount} (${currency})`}</Label>
              <Input
                id="adv-amount"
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
              <Label htmlFor="adv-date">{t.date}</Label>
              <Input id="adv-date" name="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="adv-account">{t.account}</Label>
            <Select id="adv-account" name="accountId" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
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

          <DealRateField
            id="adv-rate"
            currency={currency}
            accountCurrency={accounts.find((a) => a.id === accountId)?.currency ?? currency}
            amount={amount}
            date={date}
            error={err("rate")}
          />

          <div className="space-y-2">
            <Label htmlFor="adv-note">{t.note}</Label>
            <Textarea id="adv-note" name="note" rows={2} />
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {m.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
