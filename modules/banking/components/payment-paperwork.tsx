"use client";

import { useState, useTransition } from "react";
import { usePathname } from "next/navigation";
import { useDict } from "@/components/providers/i18n-provider";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AttachableType } from "@/lib/attachments/entities";
import {
  DeferredAttachmentField,
  uploadDeferred,
  useDeferredAttachment,
} from "@/modules/attachments/components/deferred-attachment";

// ---------------------------------------------------------------------------
// The paperwork behind a payment: the bank's reference (or SWIFT) for it, and
// the confirmation slip itself. The same two fields on every form that moves
// money, so they read, save and fail the same way everywhere.
//
// The reference rides with the form as `externalRef`. The file cannot — it
// needs the ledger row's id, which exists only after the post — so the action
// hands back the rows it wrote (`posted`) and `afterPost` uploads to each.
// See deferred-attachment.tsx for why the row comes first.
// ---------------------------------------------------------------------------

export type PostedRow = { entityType: AttachableType; entityId: string };

/** One form's picked file, and the upload that follows a successful post. */
export function usePaymentPaperwork() {
  const { file, setFile } = useDeferredAttachment();
  const [uploading, startUpload] = useTransition();
  // The page the form sits on is the one whose Documents need refreshing.
  const revalidate = usePathname();

  /**
   * Call once the action reports success. `finish(stored)` runs after the file
   * (if any) is stored on every row the payment wrote; `stored` is false only
   * when an upload failed — the payment itself is saved either way.
   */
  const afterPost = (posted: PostedRow[] | undefined, finish: (stored: boolean) => void) => {
    if (!file || !posted?.length) {
      finish(true);
      return;
    }
    startUpload(async () => {
      let stored = true;
      for (const row of posted) {
        stored = (await uploadDeferred({ posted: row, file, revalidate })) && stored;
      }
      setFile(null);
      finish(stored);
    });
  };

  return { file, setFile, uploading, afterPost };
}

/**
 * "Bank ref / SWIFT" and the file picker.
 *
 * The reference is controlled so a refused submit — which resets an
 * uncontrolled form in React 19 — does not wipe what was typed.
 */
export function PaymentPaperworkFields({
  id,
  file,
  onPickFile,
  disabled,
  error,
}: {
  id: string;
  file: File | null;
  onPickFile: (file: File | null) => void;
  disabled?: boolean;
  error?: string;
}) {
  const t = useDict().banking.manual;
  const [externalRef, setExternalRef] = useState("");

  return (
    <>
      <div className="space-y-2">
        <Label htmlFor={`${id}-external-ref`}>{t.externalRef}</Label>
        <Input
          id={`${id}-external-ref`}
          name="externalRef"
          type="text"
          className="font-mono"
          autoComplete="off"
          value={externalRef}
          onChange={(e) => setExternalRef(e.target.value)}
          disabled={disabled}
        />
        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>
      <DeferredAttachmentField file={file} onPick={onPickFile} disabled={disabled} />
    </>
  );
}
