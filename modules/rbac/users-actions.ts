"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@/lib/generated/prisma/client";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { StorageError } from "@/lib/storage";
import {
  clearUserAvatar,
  createUser,
  setUserAvatar,
  updateUser,
  setUserDisabled,
  SelfActionError,
} from "./users-service";
import {
  createUserSchema,
  updateUserSchema,
  createUserFormToRaw,
  updateUserFormToRaw,
} from "./users-schema";

export type UserFormState = {
  errors?: Record<string, string[]>;
};

function fieldErrors(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path[0]?.toString() ?? "_form";
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

// Maps a thrown write error to a form state, or rethrows what we don't own.
function writeErrorState(error: unknown): UserFormState {
  if (error instanceof ForbiddenError) return { errors: { _form: ["FORBIDDEN"] } };
  if (error instanceof SelfActionError) return { errors: { _form: ["SELF_DISABLE"] } };
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  ) {
    return { errors: { email: ["EMAIL_TAKEN"] } };
  }
  throw error;
}

export async function createUserAction(
  _prev: UserFormState,
  formData: FormData,
): Promise<UserFormState> {
  const parsed = createUserSchema.safeParse(createUserFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await createUser(parsed.data);
  } catch (error) {
    return writeErrorState(error);
  }

  revalidatePath("/settings/users");
  redirect("/settings/users");
}

export async function updateUserAction(
  id: string,
  _prev: UserFormState,
  formData: FormData,
): Promise<UserFormState> {
  const parsed = updateUserSchema.safeParse(updateUserFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await updateUser(id, parsed.data);
  } catch (error) {
    return writeErrorState(error);
  }

  revalidatePath("/settings/users");
  revalidatePath(`/settings/users/${id}`);
  redirect("/settings/users");
}

// Inline toggle for the row action; returns nothing (the client fires a toast).
export async function toggleUserDisabledAction(id: string, disabled: boolean) {
  await setUserDisabled(id, disabled);
  revalidatePath("/settings/users");
}

// --- Avatar -----------------------------------------------------------------

// Shares `ProfileFormState`'s shape rather than `UserFormState`'s because the
// same card renders both write paths (components/settings/avatar-card.tsx): the
// profile page passes the self-service pair, this page passes these.

export type AvatarFormState = {
  errors?: Record<string, string[]>;
  ok?: boolean;
};

export async function setUserAvatarAction(
  userId: string,
  _prev: AvatarFormState,
  formData: FormData,
): Promise<AvatarFormState> {
  const file = formData.get("file");
  if (!(file instanceof File)) return { errors: { file: ["FILE_REQUIRED"] } };

  try {
    await setUserAvatar({ userId, file });
  } catch (error) {
    if (error instanceof ForbiddenError) return { errors: { _form: ["FORBIDDEN"] } };
    if (error instanceof StorageError) return { errors: { file: [error.code] } };
    throw error;
  }

  revalidatePath(`/settings/users/${userId}`);
  revalidatePath("/settings/users");
  // The target may be the admin doing the editing, whose own face is in the
  // header — cheap to rebuild, and wrong-looking if it isn't.
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function clearUserAvatarAction(
  userId: string,
  _prev: AvatarFormState,
  _formData: FormData,
): Promise<AvatarFormState> {
  try {
    await clearUserAvatar(userId);
  } catch (error) {
    if (error instanceof ForbiddenError) return { errors: { _form: ["FORBIDDEN"] } };
    throw error;
  }

  revalidatePath(`/settings/users/${userId}`);
  revalidatePath("/settings/users");
  revalidatePath("/", "layout");
  return { ok: true };
}
