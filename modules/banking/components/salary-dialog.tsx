"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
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
import { createSalaryAction, type DialogFormState } from "../actions";
import type { AccountOption } from "./transfer-form";

export function SalaryDialog({ accounts }: { accounts: AccountOption[] }) {
  const dict = useDict();
  const t = dict.banking;
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(
    createSalaryAction,
    {},
  );
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.salary.success);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.salary.success]);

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
        {t.salary.new}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.salary.newTitle}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          {formError && (
            <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {formError}
            </p>
          )}

          <div className="space-y-2">
            <Label htmlFor="sal-payee">{t.salary.payee}</Label>
            <Input id="sal-payee" name="payeeName" autoComplete="off" />
            {err("payeeName") && (
              <p className="text-sm text-destructive">{err("payeeName")}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="sal-account">{t.salary.account}</Label>
            <Select id="sal-account" name="accountId" defaultValue="">
              <option value="" disabled>
                —
              </option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.currency})
                </option>
              ))}
            </Select>
            {err("accountId") && (
              <p className="text-sm text-destructive">{err("accountId")}</p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="sal-amount">{t.salary.amount}</Label>
              <Input
                id="sal-amount"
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
              <Label htmlFor="sal-period">{t.salary.period}</Label>
              <Input id="sal-period" name="period" placeholder="2026-07" autoComplete="off" />
              <p className="text-xs text-muted-foreground">{t.salary.periodHint}</p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="sal-date">{t.salary.date}</Label>
              <Input id="sal-date" name="date" type="date" />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="sal-note">{t.salary.note}</Label>
            <Textarea id="sal-note" name="note" rows={2} />
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {t.salary.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
