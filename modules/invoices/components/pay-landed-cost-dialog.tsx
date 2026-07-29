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
import { payLandedCostAction, type DialogFormState } from "../actions";
import type { PaymentAccount } from "./pay-vendor-dialog";

// Pay a shipment's freight/customs. Unlike a vendor payment, accounts are NOT
// pre-filtered to the document's currency — a USD freight bill routinely gets
// paid out of the dinar account — so the rate field appears the moment the
// chosen account's currency differs, and `amount` always stays in the document's
// currency.
export function PayLandedCostDialog({
  landedCostId,
  invoiceId,
  currency,
  remaining,
  accounts,
}: {
  landedCostId: string;
  invoiceId: string;
  currency: string;
  remaining: string;
  accounts: PaymentAccount[];
}) {
  const dict = useDict();
  const t = dict.purchases.landedCosts;
  const action = payLandedCostAction.bind(null, landedCostId, invoiceId);
  const [open, setOpen] = useState(false);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [amount, setAmount] = useState(remaining);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(action, {});
  const handled = useRef(false);

  // Freight is routinely paid in instalments, so each open starts from what's
  // still owed on the document rather than from the last typed figure.
  const handleOpenChange = (next: boolean) => {
    if (next) setAmount(remaining);
    setOpen(next);
  };

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.paySuccess);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.paySuccess]);

  const account = accounts.find((a) => a.id === accountId);
  const needsRate = Boolean(account) && account!.currency !== currency;

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.invoices.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        <HandCoins />
        {t.pay}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.payTitle}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          {formError && (
            <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {formError}
            </p>
          )}

          <AmountField
            id="lcp-amount"
            name="amount"
            label={`${t.payAmount} (${currency})`}
            full={remaining}
            value={amount}
            onValueChange={setAmount}
            error={err("amount")}
          />

          <div className="space-y-2">
            <Label htmlFor="lcp-account">{t.payAccount}</Label>
            <Select
              id="lcp-account"
              name="accountId"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
            >
              <option value="" disabled>
                —
              </option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.currency})
                </option>
              ))}
            </Select>
            {err("accountId") && <p className="text-sm text-destructive">{err("accountId")}</p>}
          </div>

          {needsRate && (
            <div className="space-y-2">
              <Label htmlFor="lcp-rate">
                {t.payRate} ({currency} → {account!.currency})
              </Label>
              <Input
                id="lcp-rate"
                name="rate"
                type="text"
                inputMode="decimal"
                className="text-end tabular-nums"
                autoComplete="off"
              />
              <p className="text-xs text-muted-foreground">{t.payRateHint}</p>
              {err("rate") && <p className="text-sm text-destructive">{err("rate")}</p>}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="lcp-date">{t.date}</Label>
            <Input id="lcp-date" name="date" type="date" />
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {t.paySubmit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
