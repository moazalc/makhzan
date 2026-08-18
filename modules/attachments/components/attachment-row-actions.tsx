"use client";

import { startTransition, useActionState } from "react";
import { Star, Trash2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import type { AttachmentFormState } from "../actions";

type Action = (
  state: AttachmentFormState,
  formData: FormData,
) => Promise<AttachmentFormState>;

/**
 * Delete, behind a confirmation.
 *
 * Deleting an attachment is not like deleting a draft: the file is usually the
 * only copy of a piece of paper that arrived once, and there is no undo. Hence
 * `tone="destructive"` and a real dialog rather than an inline icon that fires
 * on the first click (components/ui/confirm-action.tsx).
 */
export function DeleteAttachmentButton({
  action,
  id,
  name,
  revalidate,
}: {
  action: Action;
  id: string;
  name: string;
  revalidate: string;
}) {
  const dict = useDict();
  const t = dict.attachments;
  const [, formAction, pending] = useActionState<AttachmentFormState, FormData>(
    action,
    {},
  );

  return (
    <ConfirmAction
      action={(formData) => {
        formData.set("id", id);
        formData.set("revalidate", revalidate);
        formAction(formData);
      }}
      title={t.delete.title}
      body={t.delete.body.replace("{name}", name)}
      confirmLabel={dict.common.delete}
      tone="destructive"
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={pending}
        aria-label={t.delete.title}
      >
        <Trash2 className="size-4" />
      </Button>
    </ConfirmAction>
  );
}

/** Promote an image to the record's main photo. No confirmation — it's undoable. */
export function SetPrimaryButton({
  action,
  id,
  revalidate,
}: {
  action: Action;
  id: string;
  revalidate: string;
}) {
  const dict = useDict();
  const t = dict.attachments;
  const [, formAction, pending] = useActionState<AttachmentFormState, FormData>(
    action,
    {},
  );

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={pending}
      aria-label={t.setPrimary}
      title={t.setPrimary}
      onClick={() => {
        const formData = new FormData();
        formData.set("id", id);
        formData.set("revalidate", revalidate);
        startTransition(() => formAction(formData));
      }}
    >
      <Star className="size-4" />
    </Button>
  );
}
