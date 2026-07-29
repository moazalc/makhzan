"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { z } from "zod";
import { LOCALE_COOKIE } from "@/lib/i18n/config";
import { THEME_COOKIE } from "@/lib/theme/config";
import {
  updateNameSchema,
  updateNameFormToRaw,
  preferencesSchema,
  preferencesFormToRaw,
} from "./profile-schema";
import { updateMyName, updateMyPreferences } from "./profile-service";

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

/**
 * Save preferences AND mirror locale/theme into this device's cookies, so the
 * change is visible on the next render rather than only on the next sign-in.
 * Choosing "follow the organization default" clears the cookie, which is what
 * makes the fallback chain in lib/preferences.ts observable at all.
 */
export async function updatePreferencesAction(
  _prev: ProfileFormState,
  formData: FormData,
): Promise<ProfileFormState> {
  const parsed = preferencesSchema.safeParse(preferencesFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  await updateMyPreferences(parsed.data);

  const store = await cookies();
  const mirror = (name: string, value: string | null) => {
    if (value) {
      store.set(name, value, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
    } else {
      store.delete(name);
    }
  };
  mirror(LOCALE_COOKIE, parsed.data.locale);
  mirror(THEME_COOKIE, parsed.data.theme);

  revalidatePath("/", "layout");
  return { ok: true };
}
