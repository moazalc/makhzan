"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { HandCoins } from "lucide-react";
import { useDict, useI18n } from "@/components/providers/i18n-provider";
import { formatMoney } from "@/lib/format";
import { toast } from "@/components/ui/toast";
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
import { Select } from "@/components/ui/select";
import { payExpenseAction, type DialogFormState } from "../actions";
import type { AccountOption } from "./transfer-form";

// `accounts` are ALL active accounts (any currency). `amount` is entered in the
// expense's currency; paying from a different-currency account reveals a manual
// rate and previews the cash that will actually leave that account.
export function PayExpenseDialog({
  expenseId,
  accountId,
  expenseCurrency,
  remaining,
  accounts,
}: {
  expenseId: string;
  accountId: string | null;
  expenseCurrency: string;
  remaining: string;
  accounts: AccountOption[];
}) {
  const dict = useDict();
  const { locale } = useI18n();
  const t = dict.banking.expense.pay;
  const action = payExpenseAction.bind(null, expenseId);
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(action, {});
  const handled = useRef(false);

  const [selectedId, setSelectedId] = useState(accountId ?? "");
  const [amount, setAmount] = useState(remaining);
  const [rate, setRate] = useState("");

  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const selCurrency = byId.get(selectedId)?.currency;
  const crossCurrency = !!selCurrency && selCurrency !== expenseCurrency;

  // Preview the cash that leaves the account for a valid cross-currency pair.
  const cashPreview = useMemo(() => {
    if (!crossCurrency || !selCurrency) return null;
    const amt = Number(amount);
    const r = Number(rate);
    if (!Number.isFinite(amt) || amt <= 0 || !Number.isFinite(r) || r <= 0) return null;
    return formatMoney(amt * r, selCurrency, locale);
  }, [crossCurrency, selCurrency, amount, rate, locale]);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.success);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.success]);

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
            <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {formError}
            </p>
          )}

          <div className="space-y-2">
            <Label htmlFor="pay-amount">
              {t.amount} ({expenseCurrency})
            </Label>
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
            <Label htmlFor="pay-account">{t.account}</Label>
            <Select
              id="pay-account"
              name="accountId"
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
            >
              <option value="">—</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.currency})
                </option>
              ))}
            </Select>
            <p className="text-xs text-muted-foreground">{t.accountHint}</p>
          </div>

          {crossCurrency && (
            <div className="space-y-2">
              <Label htmlFor="pay-rate">
                {t.rate} ({expenseCurrency}→{selCurrency})
              </Label>
              <Input
                id="pay-rate"
                name="rate"
                type="text"
                inputMode="decimal"
                className="text-end tabular-nums"
                autoComplete="off"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                {t.rateHint}
                {cashPreview ? ` · ${t.cashOut}: ${cashPreview}` : ""}
              </p>
              {err("rate") && <p className="text-sm text-destructive">{err("rate")}</p>}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="pay-date">{t.date}</Label>
            <Input id="pay-date" name="date" type="date" />
          </div>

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
