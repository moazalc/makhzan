"use client";

import { useActionState } from "react";
import { Lock } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { closePeriodAction, type BooksFormState } from "@/modules/books/actions";
import type { CheckItem } from "@/modules/books/periods";

/**
 * Close a month (plan Decision 12): enabled only when every checklist item
 * passes, then a confirmation. The server runs the same checklist again inside
 * the close, so a stale screen can only be refused, never close a bad month.
 */
export function ClosePeriodButton({ period, checks }: { period: string; checks: CheckItem[] }) {
  const dict = useDict();
  const t = dict.books.periods;
  const [state, formAction, pending] = useActionState<BooksFormState, FormData>(closePeriodAction.bind(null, period), {});
  const code = state.errors?._form?.[0];
  const error = code ? ((dict.books.errors as Record<string, string>)[code] ?? code) : undefined;
  const ready = checks.length > 0 && checks.every((c) => c.ok);

  return (
    <div className="space-y-1">
      {ready ? (
        <ConfirmAction
          action={formAction}
          title={t.closeTitle.replace("{period}", period)}
          body={t.closeBody}
          tone="warning"
          confirmLabel={t.closeConfirm}
        >
          <Button disabled={pending}>
            <Lock />
            {t.close}
          </Button>
        </ConfirmAction>
      ) : (
        <Button disabled>
          <Lock />
          {t.close}
        </Button>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
