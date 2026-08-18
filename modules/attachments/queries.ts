import "server-only";
import type { AttachableType } from "@/lib/attachments/entities";
import {
  countAttachments,
  listAttachments,
  type AttachmentRow,
} from "./service";

// Read functions for Server Components. Thin wrappers over the service so pages
// never touch the data layer directly (architecture §3).

export type { AttachmentRow };

export function getAttachments(entityType: AttachableType, entityId: string) {
  return listAttachments(entityType, entityId);
}

export function getAttachmentCount(entityType: AttachableType, entityId: string) {
  return countAttachments(entityType, entityId);
}
