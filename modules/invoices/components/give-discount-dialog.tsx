"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { BadgePercent } from "lucide-react";
import { useDict, useI18n } from "@/components/providers/i18n-provider";
import { toast } from "@/components/ui/toast";
import { ErrorBanner } from "@/components/ui/error-banner";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { DocumentDiscountField } from "@/components/ui/document-discount-field";
import { NoteField } from "@/components/ui/note-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoney } from "@/lib/format";
import { fill } from "@/components/dashboard/format";
import { giveDiscountAction, type DialogFormState } from "../actions";

const round2 = (n: number) => Math.round(n * 100) / 100;

// A discount given after the invoice was issued (#21). Entered the way the
// draft screen's whole-invoice discount is — an amount, or a percentage of the
// invoice total — and capped at what is still owed. The server checks the cap
// again under the invoice's lock.
export function GiveDiscountDialog({
  invoiceId,
  total,
  remaining,
  currency,
}: {
  invoiceId: string;
  /** The invoice total, which a percentage is taken of. */
  total: string;
  /** What is still owed — the most that can come off. */
  remaining: string;
  currency: string;
}) {
  const dict = useDict();
  const { locale } = useI18n();
  const t = dict.invoices.lateDiscount;
  const action = giveDiscountAction.bind(null, invoiceId);
  const [open, setOpen] = useState(false);
  const [pct, setPct] = useState("");
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(action, {});
  const handled = useRef(false);

  const gross = Number(total);
  const amount = round2((gross * (Number(pct) || 0)) / 100);
  const over = amount > Number(remaining);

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
  const formError = err("_form") ?? err("amount");

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setPct("");
        setOpen(next);
      }}
    >
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        <BadgePercent />
        {dict.invoices.invoiceDetail.giveDiscount}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.hint}</DialogDescription>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          {formError && <ErrorBanner>{formError}</ErrorBanner>}

          <DocumentDiscountField
            id="discount-value"
            value={pct}
            onValueChange={setPct}
            gross={gross}
            currency={currency}
            label={t.field}
            hint={t.fieldHint}
            tooLargeLabel={t.tooLarge}
          />
          <input type="hidden" name="amount" value={amount > 0 ? amount.toFixed(2) : ""} />
          <input type="hidden" name="pct" value={pct} />
          <p className={over ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
            {fill(t.stillOpen, { amount: formatMoney(remaining, currency, locale) })}
          </p>

          <div className="space-y-2">
            <Label htmlFor="discount-date">{t.date}</Label>
            <Input id="discount-date" name="date" type="date" />
          </div>

          <NoteField id="discount-note" />

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending || amount <= 0 || over}>
              {t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
