"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { StorageError } from "@/lib/storage";
import {
  brandingSlotSchema,
  organizationInputSchema,
  organizationFormToRaw,
} from "./schema";
import { clearBranding, updateBranding, updateOrganization } from "./service";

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

// --- branding ---------------------------------------------------------------

export type BrandingFormState = {
  errors?: Record<string, string[]>;
  ok?: boolean;
};

export async function updateBrandingAction(
  _prev: BrandingFormState,
  formData: FormData,
): Promise<BrandingFormState> {
  const parsed = brandingSlotSchema.safeParse({ slot: formData.get("slot") ?? "" });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  const file = formData.get("file");
  if (!(file instanceof File)) return { errors: { file: ["FILE_REQUIRED"] } };

  try {
    await updateBranding(parsed.data.slot, file);
  } catch (error) {
    if (error instanceof ForbiddenError) return { errors: { _form: ["FORBIDDEN"] } };
    // The storage layer's codes are field-level: the user picked a file that is
    // too big or the wrong format, and the message belongs beside the picker.
    if (error instanceof StorageError) return { errors: { file: [error.code] } };
    throw error;
  }

  revalidatePath("/settings/company");
  // The logo also sits in the app shell, so the layout has to be rebuilt too.
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function clearBrandingAction(
  _prev: BrandingFormState,
  formData: FormData,
): Promise<BrandingFormState> {
  const parsed = brandingSlotSchema.safeParse({ slot: formData.get("slot") ?? "" });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await clearBranding(parsed.data.slot);
  } catch (error) {
    if (error instanceof ForbiddenError) return { errors: { _form: ["FORBIDDEN"] } };
    throw error;
  }

  revalidatePath("/settings/company");
  revalidatePath("/", "layout");
  return { ok: true };
}
