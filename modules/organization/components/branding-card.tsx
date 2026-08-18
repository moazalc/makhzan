"use client";

import { startTransition, useActionState, useState } from "react";
import { Upload } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { Field } from "@/components/ui/field";
import { FormError } from "@/components/layout/form";
import { Input } from "@/components/ui/input";
import { acceptFor, formatBytes, maxBytesFor } from "@/lib/storage/config";
import { downscaleImage } from "@/lib/storage/downscale";
import type { BrandingSlot } from "../schema";
import type { BrandingFormState } from "../actions";

type Action = (
  state: BrandingFormState,
  formData: FormData,
) => Promise<BrandingFormState>;

/**
 * One branding slot: preview, replace, remove.
 *
 * The preview URL carries a cache-buster because /api/files/org/<slot> is a
 * STABLE url — unlike an attachment, replacing the logo does not change the
 * address it lives at, so without this the browser would keep showing the old
 * one after a successful upload.
 */
function BrandingSlotEditor({
  slot,
  path,
  uploadAction,
  clearAction,
  canManage,
  label,
  hint,
}: {
  slot: BrandingSlot;
  path: string | null;
  uploadAction: Action;
  clearAction: Action;
  canManage: boolean;
  label: string;
  hint: string;
}) {
  const dict = useDict();
  const t = dict.organization.branding;
  const [state, formAction, pending] = useActionState<BrandingFormState, FormData>(
    uploadAction,
    {},
  );
  const [, clearFormAction, clearing] = useActionState<BrandingFormState, FormData>(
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
      setPreparing(true);
      try {
        // PNG survives as PNG here, so a logo keeps its transparency —
        // see lib/storage/downscale.ts.
        const smaller = await downscaleImage(picked);
        if (smaller) data.set("file", smaller, smaller.name);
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
        <div className="flex size-24 shrink-0 items-center justify-center rounded-lg bg-muted ring-1 ring-foreground/10">
          {path ? (
            // eslint-disable-next-line @next/next/no-img-element -- private file behind an auth-checked route
            <img
              src={`/api/files/org/${slot}?v=${encodeURIComponent(path)}`}
              alt={label}
              className="max-h-full max-w-full object-contain p-1"
            />
          ) : (
            <span className="px-2 text-center text-xs text-muted-foreground">
              {t.none}
            </span>
          )}
        </div>

        {canManage && (
          <form onSubmit={onSubmit} className="min-w-0 flex-1 space-y-2">
            <input type="hidden" name="slot" value={slot} />
            <Field
              id={`branding-${slot}`}
              label={label}
              error={err("file")}
              hint={hint}
            >
              <Input
                id={`branding-${slot}`}
                name="file"
                type="file"
                accept={acceptFor("org")}
                required
                disabled={busy}
              />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={busy}>
                <Upload className="size-4" />
                {preparing ? t.preparing : t.upload}
              </Button>
              {path && (
                <ConfirmAction
                  action={(formData) => {
                    formData.set("slot", slot);
                    clearFormAction(formData);
                  }}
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
      </div>
    </div>
  );
}

/**
 * Logo and stamp, on the company profile page.
 *
 * The stamp is the one worth explaining: without it every invoice that needs a
 * company seal has to be printed, stamped by hand and scanned back in. Putting
 * the image on the document removes that loop entirely, which is why it sits
 * beside the logo rather than in some attachments drawer.
 */
export function BrandingCard({
  logoPath,
  stampPath,
  uploadAction,
  clearAction,
  canManage,
}: {
  logoPath: string | null;
  stampPath: string | null;
  uploadAction: Action;
  clearAction: Action;
  canManage: boolean;
}) {
  const dict = useDict();
  const t = dict.organization.branding;
  const max = formatBytes(maxBytesFor("org"));

  return (
    <div className="grid gap-6 sm:grid-cols-2">
      <BrandingSlotEditor
        slot="logo"
        path={logoPath}
        uploadAction={uploadAction}
        clearAction={clearAction}
        canManage={canManage}
        label={t.logo}
        hint={t.logoHint.replace("{max}", max)}
      />
      <BrandingSlotEditor
        slot="stamp"
        path={stampPath}
        uploadAction={uploadAction}
        clearAction={clearAction}
        canManage={canManage}
        label={t.stamp}
        hint={t.stampHint.replace("{max}", max)}
      />
    </div>
  );
}
