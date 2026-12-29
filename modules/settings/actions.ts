"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { SEQUENCES, type SequenceKey } from "@/lib/sequences";
import {
  settingsInputSchema,
  settingsFormToRaw,
  sequenceInputSchema,
  sequenceFormToRaw,
} from "./schema";
import { MainCurrencyLockedError } from "./main-currency";
import { SettingsError, updateSettings, updateSequence } from "./service";

/** The form posts the key as a string; narrow it against the catalog. */
function isSequenceKey(value: string): value is SequenceKey {
  return Object.prototype.hasOwnProperty.call(SEQUENCES, value);
}

export type SettingsFormState = {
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

export async function updateSettingsAction(
  _prev: SettingsFormState,
  formData: FormData,
): Promise<SettingsFormState> {
  const parsed = settingsInputSchema.safeParse(settingsFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await updateSettings(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return { errors: { _form: ["FORBIDDEN"] } };
    }
    if (error instanceof MainCurrencyLockedError) return { errors: { mainCurrency: [error.message] } };
    if (error instanceof SettingsError) return { errors: { otherCurrencies: [error.code] } };
    throw error;
  }

  // Policy is read by every module, so a stale cached page anywhere would be
  // running on the old rules. Preferences change rarely; a full revalidate is
  // the cheap, correct answer.
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function updateSequenceAction(
  _prev: SettingsFormState,
  formData: FormData,
): Promise<SettingsFormState> {
  const key = formData.get("key") as string | null;
  if (!key || !isSequenceKey(key)) return { errors: { _form: ["UNKNOWN_KEY"] } };

  const parsed = sequenceInputSchema.safeParse(sequenceFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await updateSequence(key, parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return { errors: { _form: ["FORBIDDEN"] } };
    }
    throw error;
  }

  revalidatePath("/settings/numbering");
  return { ok: true };
}
