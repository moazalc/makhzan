"use server";

import { revalidatePath } from "next/cache";
import { markWhatsNewSeen } from "./service";

export async function markWhatsNewSeenAction(): Promise<void> {
  await markWhatsNewSeen();
  // The dot in the user menu is drawn by the layout.
  revalidatePath("/", "layout");
}
