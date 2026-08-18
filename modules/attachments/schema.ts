import { z } from "zod";
import { isAttachable, type AttachableType } from "@/lib/attachments/entities";

// Validation for attachment mutations, shared by the Server Actions
// (authoritative) and the client form. Messages are short CODES the UI
// localizes, per the architecture's convention.

// The (entityType, entityId) pair is deliberately not a foreign key — no
// relation can point at eleven models at once — so this is the only thing
// keeping a caller-supplied string out of the column. It narrows to the union,
// which is what lets the service look the permission up without a cast.
const entityType = z
  .string()
  .refine((value): value is AttachableType => isAttachable(value), "INVALID_ENTITY");

/** Where a file is being attached. */
export const attachmentTargetSchema = z.object({
  entityType,
  entityId: z.string().trim().min(1, "REQUIRED"),
});

export type AttachmentTarget = z.infer<typeof attachmentTargetSchema>;

export const uploadAttachmentSchema = attachmentTargetSchema.extend({
  caption: z
    .string()
    .trim()
    .max(200, "TOO_LONG")
    .transform((v) => (v === "" ? undefined : v))
    .optional(),
});

export type UploadAttachmentInput = z.infer<typeof uploadAttachmentSchema>;

export const attachmentIdSchema = z.object({
  id: z.string().trim().min(1, "REQUIRED"),
});

/**
 * Read an upload submission out of FormData. The `File` is pulled out
 * separately by the action — Zod validates the metadata, lib/storage validates
 * the bytes, and neither pretends to do the other's job.
 */
export function uploadFormToRaw(formData: FormData) {
  const str = (key: string) => (formData.get(key) as string | null) ?? "";
  return {
    entityType: str("entityType"),
    entityId: str("entityId"),
    caption: str("caption"),
  };
}
