"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Undo2 } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { reverseTransactionAction, type DialogFormState } from "../actions";

// Transactions have no detail page — the voucher link is the only handle anyone
// has on one — so the reversal action lives in the ledger row beside it. Only
// rendered for rows that pass the §4.9.4 guards; the server checks them again.
//
// A dialog rather than a plain confirm, because the reason is required and is
// the reversal's entire audit value.
export function TxnReverseButton({ txnId }: { txnId: string }) {
  const dict = useDict();
  const t = dict.banking.manual;
  const [open, setOpen] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(
    reverseTransactionAction.bind(null, txnId),
    {},
  );
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.reverseSuccess);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.reverseSuccess]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.banking.errors as Record<string, string>)[code] ?? code;
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button type="button" variant="ghost" size="sm" />}>
        <Undo2 className="rtl:-scale-x-100" />
        {t.reverse}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.reverseTitle}</DialogTitle>
        </DialogHeader>
        <form action={formAction} className="space-y-4">
          {err("_form") && <ErrorBanner>{err("_form")}</ErrorBanner>}
          <p className="text-sm text-muted-foreground">{t.reverseBody}</p>

          <div className="space-y-2">
            <Label htmlFor="rev-reason">{t.reason}</Label>
            <Textarea id="rev-reason" name="reason" rows={2} />
            {err("reason") && <p className="text-sm text-destructive">{err("reason")}</p>}
          </div>
          <div className="space-y-2">
            <Label htmlFor="rev-date">{t.date}</Label>
            {/* Defaults to today on the server: that is when the correction
                actually happened, and a reversal silently backdated into a
                closed month would change a statement someone already printed. */}
            <Input id="rev-date" name="date" type="date" max={today} />
            {err("date") && <p className="text-sm text-destructive">{err("date")}</p>}
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" variant="destructive" disabled={pending}>
              {t.reverse}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
