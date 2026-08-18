"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { StorageError } from "@/lib/storage";
import {
  attachmentIdSchema,
  uploadAttachmentSchema,
  uploadFormToRaw,
} from "./schema";
import {
  AttachmentNotFoundError,
  deleteAttachment,
  setPrimaryAttachment,
  uploadAttachment,
} from "./service";

export type AttachmentFormState = {
  errors?: Record<string, string[]>;
  ok?: boolean;
};

function fieldErrors(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path[0]?.toString() ?? "_form";
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

/**
 * Translate the thrown-by-type errors into the field CODES the form renders.
 * `StorageError` already carries a code (FILE_TOO_LARGE, FILE_TYPE_NOT_ALLOWED,
 * …) and it belongs on the file field, not the form: the user picked the wrong
 * file, and telling them so next to the picker is the difference between
 * fixing it and giving up.
 */
function toFormState(error: unknown): AttachmentFormState {
  if (error instanceof ForbiddenError) return { errors: { _form: ["FORBIDDEN"] } };
  if (error instanceof StorageError) return { errors: { file: [error.code] } };
  if (error instanceof AttachmentNotFoundError) {
    return { errors: { _form: ["NOT_FOUND"] } };
  }
  return { errors: { _form: ["UNKNOWN"] } };
}

export async function uploadAttachmentAction(
  _prev: AttachmentFormState,
  formData: FormData,
): Promise<AttachmentFormState> {
  const parsed = uploadAttachmentSchema.safeParse(uploadFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  const file = formData.get("file");
  // `instanceof File` rather than a truthiness check: an empty file input posts
  // the string "undefined" in some browsers, which would otherwise reach the
  // storage layer as a nonsense value.
  if (!(file instanceof File)) return { errors: { file: ["FILE_REQUIRED"] } };

  try {
    await uploadAttachment(parsed.data, file);
  } catch (error) {
    if (error instanceof ForbiddenError || error instanceof StorageError) {
      return toFormState(error);
    }
    throw error;
  }

  revalidateFor(formData);
  return { ok: true };
}

export async function deleteAttachmentAction(
  _prev: AttachmentFormState,
  formData: FormData,
): Promise<AttachmentFormState> {
  const parsed = attachmentIdSchema.safeParse({ id: formData.get("id") ?? "" });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await deleteAttachment(parsed.data.id);
  } catch (error) {
    if (
      error instanceof ForbiddenError ||
      error instanceof AttachmentNotFoundError
    ) {
      return toFormState(error);
    }
    throw error;
  }

  revalidateFor(formData);
  return { ok: true };
}

export async function setPrimaryAttachmentAction(
  _prev: AttachmentFormState,
  formData: FormData,
): Promise<AttachmentFormState> {
  const parsed = attachmentIdSchema.safeParse({ id: formData.get("id") ?? "" });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await setPrimaryAttachment(parsed.data.id);
  } catch (error) {
    if (
      error instanceof ForbiddenError ||
      error instanceof AttachmentNotFoundError
    ) {
      return toFormState(error);
    }
    throw error;
  }

  revalidateFor(formData);
  return { ok: true };
}

/**
 * Refresh the page the card is embedded in.
 *
 * The card is a guest on somebody else's detail page and has no idea what that
 * route is, so the page tells it via a hidden field. Validated as a same-app
 * absolute path before it reaches `revalidatePath` — it arrives in a form post
 * like everything else here, and revalidating an attacker-chosen path is a
 * cache-poisoning primitive rather than a real risk, but the check costs a line.
 */
function revalidateFor(formData: FormData): void {
  const path = formData.get("revalidate");
  if (typeof path !== "string") return;
  if (!path.startsWith("/") || path.startsWith("//")) return;
  revalidatePath(path);
}
