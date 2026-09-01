"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { z } from "zod";
import { LOCALE_COOKIE } from "@/lib/i18n/config";
import { StorageError } from "@/lib/storage";
import { THEME_COOKIE } from "@/lib/theme/config";
import { CALENDAR_COOKIE } from "@/lib/calendar/config";
import {
  updateNameSchema,
  updateNameFormToRaw,
  preferencesSchema,
  preferencesFormToRaw,
} from "./profile-schema";
import {
  clearMyAvatar,
  updateMyAvatar,
  updateMyName,
  updateMyPreferences,
} from "./profile-service";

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
  mirror(CALENDAR_COOKIE, parsed.data.calendar);

  revalidatePath("/", "layout");
  return { ok: true };
}

// --- Avatar -----------------------------------------------------------------

/**
 * Upload the actor's own picture.
 *
 * `revalidatePath("/", "layout")` rather than just "/profile": the header wears
 * this face too, so revalidating the page alone would leave the old one in the
 * topbar until the next full load — which reads as the upload having failed.
 */
export async function updateAvatarAction(
  _prev: ProfileFormState,
  formData: FormData,
): Promise<ProfileFormState> {
  const file = formData.get("file");
  if (!(file instanceof File)) return { errors: { file: ["FILE_REQUIRED"] } };

  try {
    await updateMyAvatar(file);
  } catch (error) {
    // The storage layer's codes are field-level: the user picked a file that is
    // too big or the wrong format, and the message belongs beside the picker.
    if (error instanceof StorageError) return { errors: { file: [error.code] } };
    throw error;
  }

  revalidatePath("/", "layout");
  return { ok: true };
}

export async function clearAvatarAction(
  _prev: ProfileFormState,
  _formData: FormData,
): Promise<ProfileFormState> {
  await clearMyAvatar();
  revalidatePath("/", "layout");
  return { ok: true };
}
