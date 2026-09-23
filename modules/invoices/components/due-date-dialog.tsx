"use client";

import { useActionState, useState } from "react";
import { CalendarClock } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { ErrorBanner } from "@/components/ui/error-banner";
import { setDueDateAction } from "../actions";

/**
 * Set or move an invoice's due date — "he asked for another two weeks". Opened
 * from the due line in the invoice header, on a draft too: a date set there is
 * kept at validation instead of the one from payment terms. The date is an
 * agreement, not a figure in the books, so this posts nothing.
 */
export function DueDateDialog({
  invoiceId,
  /** yyyy-mm-dd, or "" when there is none. */
  current,
  draft = false,
}: {
  invoiceId: string;
  current: string;
  /** On a draft an empty date means "from payment terms", not "never late". */
  draft?: boolean;
}) {
  const dict = useDict();
  const t = dict.invoices.sale;
  const errors = dict.invoices.errors as Record<string, string>;
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(
    async (prev: { error?: string; ok?: boolean }, formData: FormData) => {
      const result = await setDueDateAction(invoiceId, prev, formData);
      if (result.ok) setOpen(false);
      return result;
    },
    {},
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <button
            type="button"
            title={t.changeDue}
            className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-xs font-medium text-primary hover:bg-muted hover:underline"
          />
        }
      >
        <CalendarClock className="size-3.5" />
        {t.changeDueShort}
      </DialogTrigger>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t.changeDue}</DialogTitle>
        </DialogHeader>
        <form key={String(open)} action={formAction} className="space-y-4">
          {state.error && <ErrorBanner>{errors[state.error] ?? state.error}</ErrorBanner>}
          <Field id="dueDate" label={t.dueDate} hint={draft ? t.dueHintDraft : t.dueHint}>
            <Input id="dueDate" name="dueDate" type="date" defaultValue={current} />
          </Field>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>{t.cancel}</DialogClose>
            <Button type="submit" disabled={pending}>
              {t.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
