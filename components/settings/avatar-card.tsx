"use client";

import { startTransition, useActionState, useState } from "react";
import { Upload } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { Field } from "@/components/ui/field";
import { FormError } from "@/components/layout/form";
import { Input } from "@/components/ui/input";
import { UserAvatar } from "@/components/ui/user-avatar";
import { acceptFor, formatBytes, maxBytesFor } from "@/lib/storage/config";
import { makeThumbnail } from "@/lib/storage/downscale";

// ---------------------------------------------------------------------------
// The picture card — one component for both write paths.
//
// It takes its two actions as props, so the profile page passes the
// self-service pair (`updateAvatarAction` / `clearAvatarAction`) and the user
// detail page passes the admin pair bound to that user's id. Same component,
// same copy, different verbs underneath; the permission difference lives in the
// service, which is the only place it can be enforced anyway.
//
// The file is squared off in the BROWSER by `makeThumbnail` before it is
// submitted — not `downscaleImage`, which the branding card uses. makeThumbnail
// centre-crops to a 256px square, and its own comment gives the reason a crop
// beats a letterbox: every place this is shown is a square well, and grey bars
// inside a 24px chip leave almost no face. A 4 MB phone photo leaves here at
// roughly 12-15 KB, so the 512 KB server cap is never approached by real use.
//
// There is no cropping UI. The centre of the picture becomes the avatar.
// ---------------------------------------------------------------------------

export type AvatarFormState = {
  errors?: Record<string, string[]>;
  ok?: boolean;
};

type Action = (
  state: AvatarFormState,
  formData: FormData,
) => Promise<AvatarFormState>;

export function AvatarCard({
  userId,
  name,
  imagePath,
  uploadAction,
  clearAction,
  canManage = true,
}: {
  userId: string;
  name: string;
  imagePath: string | null;
  uploadAction: Action;
  clearAction: Action;
  /** False renders the picture and nothing else — a read-only view of it. */
  canManage?: boolean;
}) {
  const dict = useDict();
  const t = dict.profile.avatar;
  const [state, formAction, pending] = useActionState<AvatarFormState, FormData>(
    uploadAction,
    {},
  );
  const [, clearFormAction, clearing] = useActionState<AvatarFormState, FormData>(
    clearAction,
    {},
  );
  const [preparing, setPreparing] = useState(false);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);

    const picked = data.get("file");
    if (picked instanceof File && picked.size > 0) {
      // `preparing` is its own state rather than being folded into `pending`:
      // on a slow phone the crop is not instant, and a dead button with no
      // label is worse than one that says what it is doing.
      setPreparing(true);
      try {
        const square = await makeThumbnail(picked);
        if (square) data.set("file", square, square.name);
      } finally {
        setPreparing(false);
      }
    }

    startTransition(() => {
      formAction(data);
      form.reset();
    });
  }

  const busy = pending || preparing || clearing;

  return (
    <div className="space-y-3">
      <FormError>{err("_form")}</FormError>

      <div className="flex items-start gap-4">
        <UserAvatar id={userId} name={name} imagePath={imagePath} size="lg" />

        {canManage && (
          <form onSubmit={onSubmit} className="min-w-0 flex-1 space-y-2">
            <Field
              id="avatar-file"
              label={t.upload}
              error={err("file")}
              hint={t.hint.replace(
                "{max}",
                formatBytes(maxBytesFor("avatar")),
              )}
            >
              <Input
                id="avatar-file"
                name="file"
                type="file"
                accept={acceptFor("avatar")}
                required
                disabled={busy}
              />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={busy}>
                <Upload className="size-4" />
                {preparing ? t.preparing : t.upload}
              </Button>
              {imagePath && (
                <ConfirmAction
                  action={(formData) => clearFormAction(formData)}
                  title={t.remove.title}
                  body={t.remove.body}
                  confirmLabel={dict.common.delete}
                  tone="destructive"
                >
                  <Button type="button" variant="ghost" size="sm" disabled={busy}>
                    {dict.common.delete}
                  </Button>
                </ConfirmAction>
              )}
            </div>
          </form>
        )}

        {!canManage && !imagePath && (
          <p className="self-center text-sm text-muted-foreground">{t.none}</p>
        )}
      </div>
    </div>
  );
}
