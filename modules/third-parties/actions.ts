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
  findPartyDuplicates,
  type PartyDuplicate,
} from "./service";

export type ThirdPartyFormState = {
  errors?: Record<string, string[]>;
  /**
   * Parties that look like the one just submitted. Present ONLY on the first
   * submit that finds any — the form shows them and resubmits with
   * `confirmDuplicate`, which creates. Not an error: the submission was valid
   * and nothing is wrong with it, which is why it does not live under
   * `errors` and does not colour the form red.
   */
  duplicates?: PartyDuplicate[];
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

  // The check runs on BOTH submits, not only the first. On the confirming
  // submit its answer is no longer a question — it is the list of rows that
  // existed and matched at the moment of creation, which is what the audit
  // row records. Re-running it also means the warning cannot be bypassed by
  // posting `confirmDuplicate` at a form nobody ever saw the warning for
  // without that fact being written down.
  let duplicates: PartyDuplicate[] = [];
  try {
    duplicates = await findPartyDuplicates(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    throw error;
  }
  if (duplicates.length > 0 && formData.get("confirmDuplicate") !== "1") {
    return { duplicates };
  }

  let created;
  try {
    created = await createThirdParty(
      parsed.data,
      duplicates.map((d) => d.id),
    );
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
