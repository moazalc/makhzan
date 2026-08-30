"use client";

import { useState } from "react";
import { FileText, Upload, X } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Label } from "@/components/ui/label";
import { acceptFor, formatBytes, maxBytesFor } from "@/lib/storage/config";
import { downscaleImage, makeThumbnail } from "@/lib/storage/downscale";
import type { AttachableType } from "@/lib/attachments/entities";
import { uploadAttachmentAction } from "../actions";

// ---------------------------------------------------------------------------
// Attaching a document while CREATING the record it belongs to.
//
// <AttachmentUploader> cannot serve this case: it posts to
// `uploadAttachmentAction` immediately, and that needs an `entityId` which does
// not exist until the row has been written. So the dialogs hold the picked file
// in React state, submit their own form first, and call `uploadDeferred` with
// the id the action hands back (`DialogFormState.posted`).
//
// Everything about the bytes is IDENTICAL to the card's uploader — the same
// browser-side downscale, the same thumbnail, the same FormData keys, the same
// server action. Only the timing differs. That is why this file holds a picker
// and a submit helper and nothing else: a second upload path with its own rules
// would be a second place for the MIME and size contract to drift.
// ---------------------------------------------------------------------------

/**
 * Send a file that was picked before its record existed.
 *
 * Returns `true` when the file is stored. A `false` is NOT an error the caller
 * should treat as a failed save — the ledger row is already written and
 * committed; only the paperwork is missing, and it can be added later from the
 * record's Documents tab. Callers say exactly that rather than implying the
 * entry was lost.
 */
export async function uploadDeferred({
  posted,
  file,
  revalidate,
  caption,
}: {
  posted: { entityType: AttachableType; entityId: string };
  file: File;
  /** The route to refresh once the file lands — usually the dialog's own page. */
  revalidate: string;
  caption?: string;
}): Promise<boolean> {
  const data = new FormData();
  data.set("entityType", posted.entityType);
  data.set("entityId", posted.entityId);
  data.set("revalidate", revalidate);
  if (caption) data.set("caption", caption);

  // A photo of a receipt off a phone is 12 MP and several megabytes; the same
  // re-encode the card's uploader does, for the same reason (no native image
  // library in the container, and no server CPU to spend on a 1 vCPU VPS).
  const smaller = await downscaleImage(file);
  const upload = smaller ?? file;
  data.set("file", upload, upload.name);

  // Made from whatever is actually being uploaded, so the two depict the same
  // bytes. Absent for a PDF or an undecodable image, which is normal.
  const thumb = await makeThumbnail(upload);
  if (thumb) data.set("thumb", thumb, thumb.name);

  const result = await uploadAttachmentAction({}, data);
  return result.ok === true;
}

/**
 * The picker, sized for a dialog rather than a card.
 *
 * A controlled `File | null` instead of a real `<input name=…>` inside the
 * form: the file must NOT ride along with the entry's own submission — the
 * ledger's server actions do not read it and a stray part in that FormData
 * would just be uploaded bandwidth thrown away on every retry of a rejected
 * entry.
 */
export function DeferredAttachmentField({
  file,
  onPick,
  disabled,
}: {
  file: File | null;
  onPick: (file: File | null) => void;
  disabled?: boolean;
}) {
  const t = useDict().attachments;
  const [inputKey, setInputKey] = useState(0);

  return (
    <div className="space-y-1.5">
      <Label>{t.attachHint}</Label>

      {file ? (
        <div className="flex items-center gap-3 rounded-lg border border-input px-3 py-2">
          <FileText className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm" title={file.name}>
            {file.name}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {formatBytes(file.size)}
          </span>
          <button
            type="button"
            disabled={disabled}
            aria-label={t.remove}
            title={t.remove}
            onClick={() => {
              onPick(null);
              // Remount the input, so picking the SAME file again still fires a
              // change event — a file input does not when its value is unchanged.
              setInputKey((n) => n + 1);
            }}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>
      ) : (
        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-input px-3 py-2 text-sm text-muted-foreground hover:border-foreground/30 hover:text-foreground">
          <Upload className="size-4 shrink-0" />
          <span>{t.browse}</span>
          <input
            key={inputKey}
            type="file"
            accept={acceptFor("attachment")}
            disabled={disabled}
            className="sr-only"
            onChange={(event) => onPick(event.target.files?.[0] ?? null)}
          />
        </label>
      )}

      <p className="text-xs text-muted-foreground">
        {t.hints.limit.replace("{max}", formatBytes(maxBytesFor("attachment")))}
      </p>
    </div>
  );
}

/** Local state for one dialog's picked file. */
export function useDeferredAttachment() {
  const [file, setFile] = useState<File | null>(null);
  return { file, setFile };
}
