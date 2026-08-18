"use client";

import { startTransition, useActionState, useState } from "react";
import { Paperclip } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { FormError } from "@/components/layout/form";
import { Input } from "@/components/ui/input";
import { acceptFor, formatBytes, maxBytesFor } from "@/lib/storage/config";
import { downscaleImage } from "@/lib/storage/downscale";
import type { AttachableType } from "@/lib/attachments/entities";
import type { AttachmentFormState } from "../actions";

type Action = (
  state: AttachmentFormState,
  formData: FormData,
) => Promise<AttachmentFormState>;

/**
 * The upload row on an Attachments card.
 *
 * It intercepts its own submit rather than handing the form straight to the
 * action, because the file that should be sent is not always the file that was
 * picked: an image goes through `downscaleImage` first. That is the only reason
 * this is a controlled submit — everything else here is a plain form post.
 */
export function AttachmentUploader({
  action,
  entityType,
  entityId,
  revalidate,
}: {
  action: Action;
  entityType: AttachableType;
  entityId: string;
  /** The route to refresh after a successful upload — the page owns this. */
  revalidate: string;
}) {
  const dict = useDict();
  const t = dict.attachments;
  const [state, formAction, pending] = useActionState<
    AttachmentFormState,
    FormData
  >(action, {});
  // Set while the browser is re-encoding a photo. On a mid-range phone a 12 MP
  // image takes a second or two, and a button that looks idle in that window
  // gets pressed again.
  const [preparing, setPreparing] = useState(false);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };

  const maxBytes = maxBytesFor("attachment");

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);

    const picked = data.get("file");
    if (picked instanceof File && picked.size > 0) {
      setPreparing(true);
      try {
        const smaller = await downscaleImage(picked);
        if (smaller) data.set("file", smaller, smaller.name);
      } finally {
        setPreparing(false);
      }
    }

    startTransition(() => {
      formAction(data);
      // Clear the picker either way: on success the file is gone from here and
      // listed above, and on failure the user is picking a different one.
      form.reset();
    });
  }

  const busy = pending || preparing;

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="entityType" value={entityType} />
      <input type="hidden" name="entityId" value={entityId} />
      <input type="hidden" name="revalidate" value={revalidate} />

      <FormError>{err("_form")}</FormError>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <Field
          id="attachment-file"
          label={t.fields.file}
          error={err("file")}
          hint={t.hints.limit.replace("{max}", formatBytes(maxBytes))}
          className="flex-1"
        >
          <Input
            id="attachment-file"
            name="file"
            type="file"
            accept={acceptFor("attachment")}
            required
            disabled={busy}
          />
        </Field>

        <Field id="attachment-caption" label={t.fields.caption} className="flex-1">
          <Input
            id="attachment-caption"
            name="caption"
            maxLength={200}
            disabled={busy}
            placeholder={t.fields.captionPlaceholder}
          />
        </Field>

        <Button type="submit" disabled={busy} className="sm:mb-px">
          <Paperclip className="size-4" />
          {preparing ? t.preparing : t.upload}
        </Button>
      </div>
    </form>
  );
}
