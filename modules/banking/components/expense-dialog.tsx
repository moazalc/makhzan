"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useDict, useI18n } from "@/components/providers/i18n-provider";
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
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { CurrencySelect } from "@/components/ui/currency-select";
import { createExpenseAction, type DialogFormState } from "../actions";
import type { AccountOption } from "./transfer-form";
import type { CounterpartyOption } from "./loan-form";

type Category = { id: string; name: string; nameEn: string | null };

export function ExpenseDialog({
  categories,
  vendors,
  accounts,
}: {
  categories: Category[];
  vendors: CounterpartyOption[];
  accounts: AccountOption[];
}) {
  const dict = useDict();
  const { locale } = useI18n();
  const t = dict.banking;
  const [open, setOpen] = useState(false);
  const [onCredit, setOnCredit] = useState(false);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(
    createExpenseAction,
    {},
  );
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.expense.success);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.expense.success]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        <Plus />
        {t.expense.new}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.expense.newTitle}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          {formError && (
            <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {formError}
            </p>
          )}

          <div className="space-y-2">
            <Label htmlFor="exp-category">{t.expense.category}</Label>
            <Select id="exp-category" name="categoryId" defaultValue="">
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

          <Label className="flex items-center gap-2 font-normal">
            <Checkbox
              name="onCredit"
              value="on"
              checked={onCredit}
              onCheckedChange={(v) => setOnCredit(v === true)}
            />
            {t.expense.onCredit}
          </Label>

          <div className="space-y-2">
            <Label htmlFor="exp-vendor">{t.expense.vendor}</Label>
            <Select id="exp-vendor" name="vendorId" defaultValue="">
              <option value="">—</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.code} · {v.name}
                </option>
              ))}
            </Select>
            {err("vendorId") && (
              <p className="text-sm text-destructive">{err("vendorId")}</p>
            )}
          </div>

          {onCredit ? (
            <div className="space-y-2">
              <Label htmlFor="exp-currency">{t.expense.currency}</Label>
              <CurrencySelect id="exp-currency" name="currency" defaultValue="LYD" />
            </div>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="exp-account">{t.expense.account}</Label>
              <Select id="exp-account" name="accountId" defaultValue="">
                <option value="" disabled>
                  —
                </option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.currency})
                  </option>
                ))}
              </Select>
              {/* currency is derived from the account server-side; keep a hidden
                  default so the required field is always present */}
              <input type="hidden" name="currency" value="LYD" />
              {err("accountId") && (
                <p className="text-sm text-destructive">{err("accountId")}</p>
              )}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="exp-amount">{t.expense.amount}</Label>
              <Input
                id="exp-amount"
                name="amount"
                type="text"
                inputMode="decimal"
                className="text-end tabular-nums"
                autoComplete="off"
              />
              {err("amount") && (
                <p className="text-sm text-destructive">{err("amount")}</p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="exp-date">{t.expense.date}</Label>
              <Input id="exp-date" name="date" type="date" />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="exp-note">{t.expense.note}</Label>
            <Textarea id="exp-note" name="note" rows={2} />
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {t.expense.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
