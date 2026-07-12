"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { thirdPartyInputSchema, thirdPartyFormToRaw } from "./schema";
import {
  createThirdParty,
  updateThirdParty,
  archiveThirdParty,
  restoreThirdParty,
} from "./service";

export type ThirdPartyFormState = {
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

// A denied write surfaces as a form-level error CODE the form localizes.
const FORBIDDEN_STATE: ThirdPartyFormState = { errors: { _form: ["FORBIDDEN"] } };

export async function createThirdPartyAction(
  _prev: ThirdPartyFormState,
  formData: FormData,
): Promise<ThirdPartyFormState> {
  const parsed = thirdPartyInputSchema.safeParse(thirdPartyFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let created;
  try {
    created = await createThirdParty(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    throw error;
  }

  revalidatePath("/third-parties");
  redirect(`/third-parties/${created.id}`);
}

export async function updateThirdPartyAction(
  id: string,
  _prev: ThirdPartyFormState,
  formData: FormData,
): Promise<ThirdPartyFormState> {
  const parsed = thirdPartyInputSchema.safeParse(thirdPartyFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await updateThirdParty(id, parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    throw error;
  }

  revalidatePath("/third-parties");
  revalidatePath(`/third-parties/${id}`);
  redirect(`/third-parties/${id}`);
}

export async function archiveThirdPartyAction(id: string): Promise<void> {
  await archiveThirdParty(id);
  revalidatePath("/third-parties");
  redirect("/third-parties");
}

export async function restoreThirdPartyAction(id: string): Promise<void> {
  await restoreThirdParty(id);
  revalidatePath("/third-parties");
  revalidatePath(`/third-parties/${id}`);
  redirect(`/third-parties/${id}`);
}
