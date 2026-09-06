"use client";

import { Trash2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { discardCreditNoteAction } from "../actions";

/**
 * Throw away a DRAFT credit note.
 *
 * This exists because a draft now RESERVES the units it claims: without a way to
 * give a claim up, one abandoned draft would hold its invoice's goods for ever
 * and nothing could ever credit them again. Rendered only for a draft, and only
 * for someone who may delete — the service enforces both regardless.
 */
export function CreditNoteDiscardButton({ creditNoteId }: { creditNoteId: string }) {
  const dict = useDict();
  const t = dict.invoices.creditNote;

  return (
    <ConfirmAction
      title={t.discard}
      body={t.discardConfirm}
      tone="destructive"
      confirmLabel={t.discard}
      action={discardCreditNoteAction.bind(null, creditNoteId)}
    >
      {/* `closeOnClick` off: the item is the dialog's trigger, and a menu that
          unmounts on click takes the dialog down with it before it opens. */}
      <DropdownMenuItem closeOnClick={false} variant="destructive">
        <Trash2 />
        {t.discard}
      </DropdownMenuItem>
    </ConfirmAction>
  );
}
