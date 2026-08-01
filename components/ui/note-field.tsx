"use client";

import { useDict } from "@/components/providers/i18n-provider";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

// The note that belongs on EVERY money movement.
//
// Cash rows are immutable — a correction is a new row, never an edit — so the
// only chance to record why a payment happened is the moment it is entered.
// Half the payment dialogs used to skip the field, which meant the ledger
// remembered a number and an account and nothing about the cheque it came on.
//
// It always posts as `note`, and every action reads `note` off the FormData into
// AccountTransaction.description. Uncontrolled on purpose: the dialogs that use
// it submit and unmount, so there is nothing to keep in sync.
export function NoteField({
  id,
  name = "note",
  rows = 2,
  defaultValue,
}: {
  id: string;
  name?: string;
  rows?: number;
  defaultValue?: string;
}) {
  const dict = useDict();

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{dict.common.note}</Label>
      <Textarea
        id={id}
        name={name}
        rows={rows}
        placeholder={dict.common.notePlaceholder}
        defaultValue={defaultValue}
      />
    </div>
  );
}
