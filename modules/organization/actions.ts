"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { organizationInputSchema, organizationFormToRaw } from "./schema";
import { updateOrganization } from "./service";

export type OrganizationFormState = {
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

export async function updateOrganizationAction(
  _prev: OrganizationFormState,
  formData: FormData,
): Promise<OrganizationFormState> {
  const parsed = organizationInputSchema.safeParse(
    organizationFormToRaw(formData),
  );
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await updateOrganization(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return { errors: { _form: ["FORBIDDEN"] } };
    throw error;
  }

  // Company settings has no separate detail view — stay on the page and confirm.
  revalidatePath("/settings/company");
  return { ok: true };
}
