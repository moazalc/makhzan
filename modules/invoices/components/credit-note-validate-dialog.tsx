"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { CheckCircle2 } from "lucide-react";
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
import { validateCreditNoteAction, type DialogFormState } from "../actions";

// A dialog rather than a one-click button because validating a credit note is
// the irreversible step: it reduces the balance and, when the goods came back,
// moves stock. It's also where OVER_SETTLEMENT and INSUFFICIENT_STOCK surface,
// and those need somewhere to be read.
export function CreditNoteValidateDialog({
  creditNoteId,
  returnToStock,
}: {
  creditNoteId: string;
  returnToStock: boolean;
}) {
  const dict = useDict();
  const t = dict.invoices.creditNote;
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(
    validateCreditNoteAction,
    {},
  );
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.validateSuccess);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.validateSuccess]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.invoices.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        <CheckCircle2 />
        {t.validate}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.validateTitle}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          <input type="hidden" name="creditNoteId" value={creditNoteId} />

          {formError && (
            <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {formError}
            </p>
          )}

          <p className="text-sm text-muted-foreground">{t.validateHint}</p>
          {returnToStock && (
            <p className="text-sm text-muted-foreground">{t.validateHintStock}</p>
          )}

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {t.validate}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
