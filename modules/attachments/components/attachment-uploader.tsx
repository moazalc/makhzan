"use client";

import { startTransition, useActionState, useRef, useState } from "react";
import { FileText, Upload, X } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { FormError } from "@/components/layout/form";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  acceptFor,
  acceptList,
  formatBytes,
  maxBytesFor,
} from "@/lib/storage/config";
import { downscaleImage, makeThumbnail } from "@/lib/storage/downscale";
import { attachableOf, type AttachableType } from "@/lib/attachments/entities";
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
 *
 * THE PICKER IS A DROP ZONE, NOT A NATIVE FILE INPUT. The native control was
 * the whole problem with the old row: its "Browse…" is browser chrome that the
 * app's own styling can barely touch, so the one control that starts the whole
 * interaction read as grey text — quieter than the description field beside it.
 * The real <input type="file"> is still here and still named "file"; it is just
 * visually hidden, so `new FormData(form)` keeps working untouched and the
 * button in front of it can be an ordinary primary Button.
 *
 * The old row also never lined up: it sat two Fields and a Button in one
 * `items-end` flex row, but only the file Field carried a hint, so the two
 * inputs were a hint's height apart and the button aligned to neither. Splitting
 * picker from caption fixes that by construction — the caption row now holds two
 * controls of the same height and nothing else.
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
  // Mirrors the hidden input purely so the picked file can be shown and cleared.
  // The input remains the source of truth for what gets posted.
  const [picked, setPicked] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };

  const maxBytes = maxBytesFor("attachment");
  // An entity may take a narrower set than the namespace allows — products
  // accept PDFs only here, because their photos are a field on the product
  // form. The server re-checks against the namespace rule regardless.
  const entityMimes = attachableOf(entityType).mimes;
  const accept = entityMimes ? acceptList(entityMimes) : acceptFor("attachment");
  const busy = pending || preparing;
  const fileError = err("file");

  function clearFile() {
    if (inputRef.current) inputRef.current.value = "";
    setPicked(null);
  }

  /** Hand dropped files to the real input, so there is still one source. */
  function onDrop(event: React.DragEvent) {
    event.preventDefault();
    setDragging(false);
    if (busy) return;
    const file = event.dataTransfer.files?.[0];
    if (!file || !inputRef.current) return;
    // Assigning a DataTransfer's FileList is the supported way to fill a file
    // input programmatically — it keeps the input, and therefore FormData, in
    // charge of what is actually posted.
    const transfer = new DataTransfer();
    transfer.items.add(file);
    inputRef.current.files = transfer.files;
    setPicked(file);
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);

    const chosen = data.get("file");
    if (chosen instanceof File && chosen.size > 0) {
      setPreparing(true);
      try {
        const smaller = await downscaleImage(chosen);
        if (smaller) data.set("file", smaller, smaller.name);

        // Thumbnail from whichever version is actually being uploaded, so the
        // two always depict the same bytes. Null for a PDF and for any browser
        // that could not decode the image — the server stores none and every
        // reader falls back to the full file.
        const source = smaller ?? chosen;
        const thumb = await makeThumbnail(source);
        if (thumb) data.set("thumb", thumb, thumb.name);
      } finally {
        setPreparing(false);
      }
    }

    startTransition(() => {
      formAction(data);
      // Clear the picker either way: on success the file is gone from here and
      // listed above, and on failure the user is picking a different one.
      form.reset();
      setPicked(null);
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="entityType" value={entityType} />
      <input type="hidden" name="entityId" value={entityId} />
      <input type="hidden" name="revalidate" value={revalidate} />

      <FormError>{err("_form")}</FormError>

      {/* The real control. Hidden, never removed — FormData reads it. Out of
          the tab order because the Browse button in front of it is the control
          people are meant to reach; two stops for one thing, one of them
          invisible, is worse than one. It keeps a name for the times focus
          lands here anyway (a validation jump, for instance). */}
      <input
        ref={inputRef}
        type="file"
        name="file"
        accept={accept}
        disabled={busy}
        tabIndex={-1}
        aria-label={t.fields.file}
        className="sr-only"
        onChange={(event) => setPicked(event.target.files?.[0] ?? null)}
      />

      {picked ? (
        <div className="flex items-center gap-3 rounded-lg border border-input px-3 py-2">
          <FileText className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm" title={picked.name}>
            {picked.name}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {formatBytes(picked.size)}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={clearFile}
            disabled={busy}
            aria-label={t.remove}
          >
            <X className="size-4" />
          </Button>
        </div>
      ) : (
        // Not a button and not a label: the whole zone accepts a drop, while
        // the click target inside it stays a single, obvious control.
        <div
          onDragOver={(event) => {
            event.preventDefault();
            if (!busy) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            "flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-6 text-center transition-colors",
            dragging ? "border-primary bg-accent/60" : "border-input",
            fileError && "border-destructive",
            busy && "opacity-50",
          )}
        >
          <Upload className="size-5 text-muted-foreground" />
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="text-sm text-muted-foreground">{t.dropHint}</span>
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              {t.browse}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {t.hints.limit.replace("{max}", formatBytes(maxBytes))}
          </p>
        </div>
      )}

      {fileError && (
        <p className="text-sm font-medium text-destructive">{fileError}</p>
      )}

      {/* Two controls of the same height and nothing else, so they line up. */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <Field
          id="attachment-caption"
          label={t.fields.caption}
          className="flex-1"
        >
          <Input
            id="attachment-caption"
            name="caption"
            maxLength={200}
            disabled={busy}
            placeholder={t.fields.captionPlaceholder}
          />
        </Field>

        <Button type="submit" disabled={busy || !picked}>
          <Upload className="size-4" />
          {preparing ? t.preparing : t.upload}
        </Button>
      </div>
    </form>
  );
}
