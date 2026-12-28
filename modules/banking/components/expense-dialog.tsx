"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Plus, Pencil } from "lucide-react";
import { useDict, useI18n } from "@/components/providers/i18n-provider";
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
import { createExpenseAction, updateExpenseAction, type DialogFormState } from "../actions";
import type { AccountOption } from "./transfer-form";
import { accountOptionLabel } from "@/modules/banking/colors";

type Category = { id: string; name: string; nameEn: string | null };

// Defaults for the edit mode. Absent → create mode.
export type ExpenseInitial = {
  id: string;
  categoryId: string;
  accountId: string;
  amount: string;
  date: string;
  note: string;
  /** What it was recorded at, 1 of its currency in the main one. "" when unknown. */
  rate: string;
};

export function ExpenseDialog({
  categories,
  accounts,
  expense,
}: {
  categories: Category[];
  accounts: AccountOption[];
  expense?: ExpenseInitial;
}) {
  const dict = useDict();
  const { locale } = useI18n();
  const t = dict.banking.expense;
  const isEdit = !!expense;
  const [open, setOpen] = useState(false);
  const action = isEdit
    ? updateExpenseAction.bind(null, expense!.id)
    : createExpenseAction;
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(action, {});
  const [accountId, setAccountId] = useState(expense?.accountId ?? "");
  const [amount, setAmount] = useState(expense?.amount ?? "");
  const [date, setDate] = useState(expense?.date ?? "");
  const currencyOf = (id: string | undefined) => accounts.find((a) => a.id === id)?.currency ?? "";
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
      <DialogTrigger
        render={
          isEdit ? (
            <Button size="sm" variant="outline" />
          ) : (
            <Button size="sm" />
          )
        }
      >
        {isEdit ? <Pencil /> : <Plus />}
        {isEdit ? dict.banking.actions.edit : t.new}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isEdit ? t.editTitle : t.newTitle}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          {formError && (
            <ErrorBanner>{formError}</ErrorBanner>
          )}

          <div className="space-y-2">
            <Label htmlFor="exp-category">{t.category}</Label>
            <Select id="exp-category" name="categoryId" defaultValue={expense?.categoryId ?? ""}>
              <option value="" disabled>
                —
              </option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {locale === "ar" ? c.name : c.nameEn ?? c.name}
                </option>
              ))}
            </Select>
            {err("categoryId") && (
              <p className="text-sm text-destructive">{err("categoryId")}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="exp-account">{t.account}</Label>
            <Select id="exp-account" name="accountId" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="" disabled>
                —
              </option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {accountOptionLabel(a)}
                </option>
              ))}
            </Select>
            {err("accountId") && (
              <p className="text-sm text-destructive">{err("accountId")}</p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="exp-amount">{t.amount}</Label>
              <Input
                id="exp-amount"
                name="amount"
                type="text"
                inputMode="decimal"
                className="text-end tabular-nums"
                autoComplete="off"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              {err("amount") && (
                <p className="text-sm text-destructive">{err("amount")}</p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="exp-date">{t.date}</Label>
              <Input id="exp-date" name="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>

          <DealRateField
            id="exp-rate"
            currency={currencyOf(accountId)}
            accountCurrency={currencyOf(accountId)}
            amount={amount}
            date={date}
            initial={expense && currencyOf(expense.accountId) === currencyOf(accountId) ? expense.rate : ""}
            error={err("rate")}
          />

          <div className="space-y-2">
            <Label htmlFor="exp-note">{t.note}</Label>
            <Textarea id="exp-note" name="note" rows={2} defaultValue={expense?.note ?? ""} />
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
