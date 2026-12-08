"use client";

import { useActionState, useId, useState } from "react";
import { LockOpen } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { Input } from "@/components/ui/input";
import { reopenPeriodAction, type BooksFormState } from "@/modules/books/actions";

/**
 * Reopen the latest closed month (plan Decisions 1 and 12): a required reason,
 * then a confirmation. Same shape as ReverseEntryButton: the reason lives in a
 * small form and the dialog submits it by id, so an empty reason skips the
 * dialog and surfaces the server's REQUIRED.
 */
export function ReopenPeriodButton({ period }: { period: string }) {
  const dict = useDict();
  const t = dict.books.periods;
  const formId = useId();
  const [reason, setReason] = useState("");
  const [state, formAction] = useActionState<BooksFormState, FormData>(reopenPeriodAction.bind(null, period), {});
  const code = state.errors?._form?.[0] ?? state.errors?.reason?.[0];
  const error = code ? ((dict.books.errors as Record<string, string>)[code] ?? code) : undefined;

  return (
    <form id={formId} action={formAction} className="flex flex-wrap items-start gap-2">
      <div className="space-y-1">
        <Input
          name="reason"
          aria-label={t.reopenReason}
          placeholder={t.reopenReason}
          autoComplete="off"
          className="w-56"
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
        title={t.reopenTitle.replace("{period}", period)}
        body={t.reopenBody}
        tone="destructive"
        confirmLabel={t.reopenConfirm}
        enabled={reason.trim() !== ""}
      >
        <Button type="submit" variant="outline">
          <LockOpen />
          {t.reopen}
        </Button>
      </ConfirmAction>
    </form>
  );
}
