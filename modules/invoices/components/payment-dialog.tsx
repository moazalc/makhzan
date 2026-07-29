"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { HandCoins } from "lucide-react";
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
import { AmountField } from "@/components/ui/amount-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { registerPaymentAction, type DialogFormState } from "../actions";

export type PaymentAccount = { id: string; ref: string; name: string; currency: string };

// Accounts are pre-filtered to the invoice's currency by the caller. `remaining`
// pre-fills the amount so a single click settles the invoice in full.
export function PaymentDialog({
  invoiceId,
  customerId,
  remaining,
  accounts,
}: {
  invoiceId: string;
  customerId: string;
  remaining: string;
  accounts: PaymentAccount[];
}) {
  const dict = useDict();
  const t = dict.invoices.payment;
  const action = registerPaymentAction.bind(null, invoiceId, customerId);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(remaining);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(action, {});
  const handled = useRef(false);

  // Each open starts from the current remaining — an earlier partial payment in
  // this same session may have moved it since the dialog last closed.
  const handleOpenChange = (next: boolean) => {
    if (next) setAmount(remaining);
    setOpen(next);
  };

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
            <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {formError}
            </p>
          )}

          <AmountField
            id="pay-amount"
            name="amount"
            label={t.amount}
            full={remaining}
            value={amount}
            onValueChange={setAmount}
            error={err("amount")}
          />

          <div className="space-y-2">
            <Label htmlFor="pay-account">{t.account}</Label>
            <Select id="pay-account" name="accountId" defaultValue={accounts[0]?.id ?? ""}>
              <option value="" disabled>
                —
              </option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.currency})
                </option>
              ))}
            </Select>
            <p className="text-xs text-muted-foreground">{t.accountHint}</p>
            {err("accountId") && <p className="text-sm text-destructive">{err("accountId")}</p>}
          </div>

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
