"use client";

import { useActionState, useId, useState } from "react";
import { Undo2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { Input } from "@/components/ui/input";
import { reverseManualEntryAction, type BooksFormState } from "@/modules/books/actions";

/**
 * Reverse a manual entry (plan Decision 10): a required reason, then a
 * confirmation. The reason lives in a small form on the page and the dialog
 * submits it by id, so an empty reason skips the dialog and surfaces the
 * server's REQUIRED instead of asking a pointless question.
 */
export function ReverseEntryButton({ entryId }: { entryId: string }) {
  const dict = useDict();
  const t = dict.books.reverse;
  const formId = useId();
  const [reason, setReason] = useState("");
  const [state, formAction] = useActionState<BooksFormState, FormData>(reverseManualEntryAction.bind(null, entryId), {});
  const code = state.errors?._form?.[0] ?? state.errors?.reason?.[0];
  const error = code ? ((dict.books.errors as Record<string, string>)[code] ?? code) : undefined;

  return (
    <form id={formId} action={formAction} className="flex flex-wrap items-start gap-2">
      <div className="space-y-1">
        <Input
          name="reason"
          aria-label={t.reason}
          placeholder={t.reason}
          autoComplete="off"
          className="w-64"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          // Enter would submit the form without the confirmation dialog.
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
        />
        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>
      <ConfirmAction
        formId={formId}
        title={t.title}
        body={t.body}
        tone="destructive"
        confirmLabel={t.confirm}
        enabled={reason.trim() !== ""}
      >
        <Button type="submit" variant="outline">
          <Undo2 />
          {t.button}
        </Button>
      </ConfirmAction>
    </form>
  );
}
