"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { updateNameSchema, updateNameFormToRaw } from "./profile-schema";
import { updateMyName } from "./profile-service";

export type ProfileFormState = {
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

export async function updateNameAction(
  _prev: ProfileFormState,
  formData: FormData,
): Promise<ProfileFormState> {
  const parsed = updateNameSchema.safeParse(updateNameFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  await updateMyName(parsed.data);
  revalidatePath("/profile");
  return { ok: true };
}
