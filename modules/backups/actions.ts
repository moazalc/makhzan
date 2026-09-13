"use server";

import { revalidatePath } from "next/cache";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { BackupError, requestBackupNow, type BackupRequestOutcome } from "./service";

export type BackupNowState = {
  outcome?: BackupRequestOutcome;
  error?: "FORBIDDEN" | BackupError["code"];
  /** Changes on every submission, so the same outcome twice still toasts twice. */
  at?: number;
};

export async function requestBackupAction(_prev: BackupNowState): Promise<BackupNowState> {
  try {
    const outcome = await requestBackupNow({});
    revalidatePath("/settings/backups");
    return { outcome, at: Date.now() };
  } catch (error) {
    if (error instanceof ForbiddenError) return { error: "FORBIDDEN", at: Date.now() };
    if (error instanceof BackupError) return { error: error.code, at: Date.now() };
    throw error;
  }
}
