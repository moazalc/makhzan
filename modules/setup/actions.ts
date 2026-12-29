"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { MainCurrencyLockedError } from "@/modules/settings/main-currency";
import { setupInputSchema, type SetupRaw } from "./schema";
import { SetupError, completeSetup } from "./service";

/** The error's code, or nothing: a finished setup leaves for the dashboard. */
export async function completeSetupAction(raw: SetupRaw): Promise<{ error: string }> {
  const parsed = setupInputSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "INVALID" };

  try {
    await completeSetup(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return { error: "FORBIDDEN" };
    if (error instanceof MainCurrencyLockedError) return { error: error.message };
    // Somebody else finished it first: the app is ready either way.
    if (!(error instanceof SetupError)) throw error;
  }

  revalidatePath("/", "layout");
  redirect("/");
}
