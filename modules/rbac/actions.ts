"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@/lib/generated/prisma/client";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { roleInputSchema, roleFormToRaw } from "./schema";
import { createRole, updateRole, deleteRole, SystemRoleError } from "./service";

export type RoleFormState = {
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
function writeErrorState(error: unknown): RoleFormState {
  if (error instanceof ForbiddenError) return { errors: { _form: ["FORBIDDEN"] } };
  if (error instanceof SystemRoleError) return { errors: { _form: ["SYSTEM_ROLE"] } };
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  ) {
    return { errors: { name: ["NAME_TAKEN"] } };
  }
  throw error;
}

export async function createRoleAction(
  _prev: RoleFormState,
  formData: FormData,
): Promise<RoleFormState> {
  const parsed = roleInputSchema.safeParse(roleFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await createRole(parsed.data);
  } catch (error) {
    return writeErrorState(error);
  }

  revalidatePath("/settings/roles");
  redirect("/settings/roles");
}

export async function updateRoleAction(
  id: string,
  _prev: RoleFormState,
  formData: FormData,
): Promise<RoleFormState> {
  const parsed = roleInputSchema.safeParse(roleFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await updateRole(id, parsed.data);
  } catch (error) {
    return writeErrorState(error);
  }

  revalidatePath("/settings/roles");
  revalidatePath(`/settings/roles/${id}`);
  redirect("/settings/roles");
}

export async function deleteRoleAction(id: string): Promise<void> {
  await deleteRole(id);
  revalidatePath("/settings/roles");
  redirect("/settings/roles");
}
