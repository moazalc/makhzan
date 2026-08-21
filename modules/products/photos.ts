import "server-only";
import { IMAGE_MIMES } from "@/lib/storage/config";
import {
  deleteAttachment,
  listAttachments,
  setPrimaryAttachment,
  uploadAttachment,
  type AttachmentRow,
} from "@/modules/attachments/service";

// ---------------------------------------------------------------------------
// A product's photos, applied as one batch when the product form is saved.
//
// WHY A BATCH AND NOT THE ATTACHMENTS CARD. Everywhere else in the app a file
// is uploaded the moment it is picked, because the record it hangs off already
// exists. A product being CREATED does not exist yet — there is no id to attach
// anything to until the form is saved — so its photos have to be held in the
// browser and applied afterwards. Edit works the same way rather than
// differently, so that "photos are a field of this form, saved when you press
// Save" is one rule with no exceptions: picking a photo and then pressing
// Cancel must discard it exactly the way typing in a field and pressing Cancel
// does.
//
// Nothing here reimplements a write. Each operation goes through the ordinary
// attachment command — same permission, same audit row against the product,
// same event — so a photo added on the form is indistinguishable in the record
// from one added any other way.
// ---------------------------------------------------------------------------

/** One photo the browser is asking us to store. */
export type IncomingPhoto = {
  file: File;
  /** The browser's small square copy, when it managed to make one. */
  thumb: File | null;
  /** Position in the submitted list — how `primary: {new: n}` addresses it. */
  index: number;
};

export type SyncPhotosInput = {
  productId: string;
  /** Attachment ids to detach, from photos that were already stored. */
  removeIds: string[];
  added: IncomingPhoto[];
  /**
   * Which photo ends up as the product's main one, or null to leave it alone.
   * `existing` names an attachment id; `new` names an index into `added`, since
   * the browser cannot know an id for a file it has not uploaded yet.
   */
  primary: { existing: string } | { new: number } | null;
};

export type SyncPhotosResult = {
  /**
   * What was stored, BY INDEX. The index is how the form maps an outcome back
   * to the draft that produced it, and it has to be the index rather than the
   * filename: three photos taken on a phone are all called "image.jpg", so a
   * result keyed by name cannot say which one failed.
   *
   * The form uses this to rewrite each stored draft as an existing photo. That
   * is what makes a second Save a genuine retry of only the failures instead of
   * a second upload of everything that already worked.
   */
  uploaded: { index: number; id: string }[];
  removed: number;
  /**
   * Photos that could not be stored. The product itself is already saved by the
   * time this runs, so a failure here is reported and never thrown: losing a
   * whole edit because one of five photos was a corrupt JPEG would be a much
   * worse outcome than saying so.
   */
  failed: { index: number; name: string }[];
};

export async function syncProductPhotos(
  input: SyncPhotosInput,
): Promise<SyncPhotosResult> {
  const failed: { index: number; name: string }[] = [];
  let removed = 0;

  // Removals first: if someone swaps one photo for another, doing it in this
  // order means the storage high-water mark is one photo lower, and a removal
  // is the operation least likely to fail.
  for (const id of input.removeIds) {
    try {
      await deleteAttachment(id);
      removed += 1;
    } catch {
      // The row is already gone (a second tab, a double submit) or the caller
      // may not touch it — either way the user's intent is satisfied or will be
      // reported by the permission error the uploads raise.
    }
  }

  const uploadedIds = new Map<number, string>();
  for (const photo of input.added) {
    try {
      const row = await uploadAttachment(
        { entityType: "Product", entityId: input.productId },
        photo.file,
        photo.thumb,
        // Images only. This is the counterpart of the PDF-only rule on the
        // products Documents card: neither box will take the other's files, so
        // the split holds no matter which one a file is dropped into.
        IMAGE_MIMES,
      );
      uploadedIds.set(photo.index, row.id);
    } catch {
      failed.push({ index: photo.index, name: photo.file.name });
    }
  }

  await applyPrimary(input, uploadedIds);

  return {
    uploaded: [...uploadedIds].map(([index, id]) => ({ index, id })),
    removed,
    failed,
  };
}

/**
 * Point the product's main photo at whatever the form said, once the ids of
 * newly uploaded photos are known.
 *
 * Silent on failure for the same reason the loops above are: the photos are
 * stored, and which one is the main one is the least consequential thing on
 * this page. It is also self-correcting — `getPrimaryImages` falls back to the
 * oldest photo, and the star is one click away on the next edit.
 */
async function applyPrimary(
  input: SyncPhotosInput,
  uploadedIds: Map<number, string>,
): Promise<void> {
  if (!input.primary) return;

  const id =
    "existing" in input.primary
      ? input.primary.existing
      : uploadedIds.get(input.primary.new);
  // The chosen photo may be exactly the one that failed to upload.
  if (!id) return;

  try {
    await setPrimaryAttachment(id);
  } catch {
    /* see the doc comment */
  }
}

/** A product's photos, oldest first, primary first. Read-side convenience. */
export function listProductPhotos(productId: string): Promise<AttachmentRow[]> {
  return listAttachments("Product", productId, "IMAGE");
}
