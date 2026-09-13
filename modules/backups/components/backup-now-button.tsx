"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { DatabaseBackup, Loader2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { requestBackupAction, type BackupNowState } from "../actions";
import type { RunState } from "../catalog";

// While a backup is queued or running the page re-reads the folder every few
// seconds, so "Waiting to start…" turns into "Backing up…" and then into a new
// row without anyone reaching for reload. Idle pages don't poll at all.
const POLL_MS = 5000;

export function BackupNowButton({ runState }: { runState: RunState }) {
  const t = useDict().backups;
  const router = useRouter();
  const [state, formAction, pending] = useActionState<BackupNowState, FormData>(
    requestBackupAction,
    {},
  );

  useEffect(() => {
    if (!state.at) return;
    if (state.error) toast.error(t.errors[state.error]);
    else if (state.outcome) toast.success(t.outcome[state.outcome]);
  }, [state, t]);

  useEffect(() => {
    if (runState === "idle") return;
    const id = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(id);
  }, [runState, router]);

  const busy = pending || runState !== "idle";
  const label =
    runState === "running" ? t.state.running : runState === "queued" ? t.state.queued : t.backUpNow;

  return (
    <form action={formAction}>
      <Button type="submit" disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <DatabaseBackup />}
        {label}
      </Button>
    </form>
  );
}
