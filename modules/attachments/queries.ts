import "server-only";
import type { AttachableType } from "@/lib/attachments/entities";
import {
  countAttachments,
  getPrimaryImages,
  listAttachments,
  type AttachmentKind,
  type AttachmentRow,
} from "./service";

// Read functions for Server Components. Thin wrappers over the service so pages
// never touch the data layer directly (architecture §3).

export type { AttachmentRow, AttachmentKind };

export function getAttachments(
  entityType: AttachableType,
  entityId: string,
  kind?: AttachmentKind,
) {
  return listAttachments(entityType, entityId, kind);
}

export function getAttachmentCount(
  entityType: AttachableType,
  entityId: string,
  kind?: AttachmentKind,
) {
  return countAttachments(entityType, entityId, kind);
}

/**
 * The representative picture for each of many records, for a list page.
 * See `getPrimaryImages` — one query for the whole page, not one per row.
 */
export function getPrimaryImagesFor(
  entityType: AttachableType,
  entityIds: readonly string[],
) {
  return getPrimaryImages(entityType, entityIds);
}
