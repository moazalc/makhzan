"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@/lib/generated/prisma/client";
import { ForbiddenError } from "@/lib/rbac/enforce";
import {
  assignRole,
  createUser,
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

// Assigns (or clears, when roleId is empty) a user's role, then refreshes the
// list. Enforcement lives in the service; a denied call throws and surfaces via
// the error boundary.
export async function assignRoleAction(userId: string, roleId: string) {
  await assignRole(userId, roleId || null);
  revalidatePath("/settings/users");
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
