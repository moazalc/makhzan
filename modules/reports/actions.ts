"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { deleteSavedView, saveView, SavedViewError } from "./saved-views";

// Server actions for saved views — the only writes the reports module has.
//
// Both redirect back to the view they acted on rather than returning form
// state: there is no field to correct and nothing to re-render in place, and a
// redirect keeps the reader's period, dimension and comparison intact.

export async function saveViewAction(formData: FormData): Promise<void> {
  const reportKey = String(formData.get("reportKey") ?? "");
  const name = String(formData.get("name") ?? "");
  const query = String(formData.get("query") ?? "");

  try {
    await saveView({ reportKey, name, query });
  } catch (error) {
    // A blank name or a stale report key is a slip, not an incident: the
    // reader goes back to exactly the view they were looking at. A permission
    // denial is left to the page guard, which renders the real 403.
    if (error instanceof SavedViewError) {
      redirect(query ? `/reports/${reportKey}?${query}` : `/reports/${reportKey}`);
    }
    if (error instanceof ForbiddenError) throw error;
    throw error;
  }

  revalidatePath(`/reports/${reportKey}`);
  revalidatePath("/reports");
  redirect(query ? `/reports/${reportKey}?${query}` : `/reports/${reportKey}`);
}

export async function deleteSavedViewAction(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  const reportKey = String(formData.get("reportKey") ?? "");

  await deleteSavedView(id);

  revalidatePath(`/reports/${reportKey}`);
  revalidatePath("/reports");
  redirect(`/reports/${reportKey}`);
}
