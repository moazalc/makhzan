"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Banknote } from "lucide-react";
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
import { refundCreditNoteAction, type DialogFormState } from "../actions";

export type RefundAccount = { id: string; name: string; currency: string };

// Hand cash back to a customer against a validated credit note. Accounts are
// pre-filtered to the note's currency (the refund pays out in that currency), so
// there's no rate field — unlike a landed-cost payment. `refundable` is the
// customer credit still owed, and it prefills and bounds the amount.
export function RefundCreditNoteDialog({
  creditNoteId,
  currency,
  refundable,
  accounts,
}: {
  creditNoteId: string;
  currency: string;
  refundable: string;
  accounts: RefundAccount[];
}) {
  const dict = useDict();
  const t = dict.invoices.creditNote;
  const action = refundCreditNoteAction.bind(null, creditNoteId);
  const [open, setOpen] = useState(false);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [amount, setAmount] = useState(refundable);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(action, {});
  const handled = useRef(false);

  // Each open starts from what's currently refundable — an earlier partial
  // refund in this session may have moved it since the dialog last closed.
  const handleOpenChange = (next: boolean) => {
    if (next) setAmount(refundable);
    setOpen(next);
  };

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.refundSuccess);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.refundSuccess]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.invoices.errors as Record<string, string>)[code] ?? code;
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
          <DialogTitle>{t.refundTitle}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          <p className="text-sm text-muted-foreground">{t.refundHint}</p>

          {formError && (
            <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {formError}
            </p>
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
            <Label htmlFor="rf-account">{t.refundAccount}</Label>
            <Select
              id="rf-account"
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

          <div className="space-y-2">
            <Label htmlFor="rf-date">{t.refundDate}</Label>
            <Input id="rf-date" name="date" type="date" />
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending || accounts.length === 0}>
              {t.refundSubmit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
