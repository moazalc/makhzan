import "server-only";
import { createReadStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { prisma } from "@/lib/prisma";
import { writeAudit, type AuditRecord } from "@/lib/audit";
import { command } from "@/lib/command";
import { enforce } from "@/lib/rbac/enforce";
import { getCurrentUser } from "@/lib/rbac/session";
import { getClientInfo, getLogger, getRequestId } from "@/lib/request-context";
import {
  backupHealth,
  findBackupPart,
  isMounted,
  listBackups,
  readLastRun,
  readRunState,
  REQUEST_FILE,
  type BackupEntry,
  type BackupHealth,
  type BackupPart,
  type LastRun,
  type RunState,
} from "./catalog";

// ---------------------------------------------------------------------------
// Settings → Backups. The host makes the backups (deploy/backup.sh); this app
// only LOOKS at them and ASKS for one.
//
// That split is the security design, not a convenience. The backup folder is
// mounted read-only, so nothing here — and nothing that compromises this
// process — can delete or overwrite a backup. The single writable path is the
// requests folder, and the only thing ever written there is a note saying
// "please back up", which a systemd unit on the host turns into a real run.
// ---------------------------------------------------------------------------

/** Read at call time, not module load, so a test can point it at a temp dir. */
export function backupRoot(): string {
  return (
    process.env.BACKUP_ROOT ??
    (process.env.NODE_ENV === "production" ? "/app/backups" : "backups")
  );
}

export function backupRequestsDir(): string {
  return (
    process.env.BACKUP_REQUESTS_DIR ??
    (process.env.NODE_ENV === "production" ? "/app/backup-requests" : "backup-requests")
  );
}

export class BackupError extends Error {
  constructor(readonly code: "REQUESTS_UNAVAILABLE") {
    super(code);
    this.name = "BackupError";
  }
}

/**
 * Not a ForbiddenError: that names a permission key, and there is no key that
 * grants a download. Being a super admin is the only way.
 */
export class SuperAdminOnlyError extends Error {
  constructor() {
    super("Downloading a backup requires a super admin");
    this.name = "SuperAdminOnlyError";
  }
}

export type BackupsOverview = {
  mounted: boolean;
  health: BackupHealth;
  entries: BackupEntry[];
  lastRun: LastRun | null;
  runState: RunState;
  canDownload: boolean;
};

export async function getBackupsOverview(): Promise<BackupsOverview> {
  await enforce("backups:read");
  const root = backupRoot();
  const [user, mounted] = await Promise.all([getCurrentUser(), isMounted(root)]);

  if (!mounted) {
    return {
      mounted,
      health: "unmounted",
      entries: [],
      lastRun: null,
      runState: "idle",
      canDownload: user?.isSuperAdmin === true,
    };
  }

  const [entries, lastRun, runState] = await Promise.all([
    listBackups(root),
    readLastRun(root),
    readRunState(root, backupRequestsDir()),
  ]);

  return {
    mounted,
    health: backupHealth({ mounted, entries, lastRun, now: new Date() }),
    entries,
    lastRun,
    runState,
    canDownload: user?.isSuperAdmin === true,
  };
}

export type BackupRequestOutcome = "queued" | "already-queued" | "running";

/**
 * "Back up now". Pressing it twice, or while a backup runs, is not an error —
 * the person gets the backup they asked for either way — so those come back as
 * outcomes, and every press is audited with the one it got.
 */
export const requestBackupNow = command<Record<string, never>, BackupRequestOutcome>({
  permission: "backups:read",
  audit: { action: "backup.request", entityType: "Backup" },
  handler: async (ctx) => {
    const state = await readRunState(backupRoot(), backupRequestsDir());
    if (state === "running") {
      ctx.audit({ meta: { outcome: "running" } });
      return "running";
    }

    try {
      // `wx`: the file's existence IS the queue, so a second press must not
      // overwrite the first — it finds it and says so.
      await writeFile(
        // turbopackIgnore: the root comes from env at runtime; without this the
        // build traces the entire project into the standalone output.
        path.join(/*turbopackIgnore: true*/ backupRequestsDir(), REQUEST_FILE),
        JSON.stringify({ requestedBy: ctx.user.email, requestedAt: new Date().toISOString() }),
        { flag: "wx" },
      );
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST") {
        ctx.audit({ meta: { outcome: "already-queued" } });
        return "already-queued";
      }
      // No folder, or not writable: the host side of DEPLOY.md was not done.
      if (code === "ENOENT" || code === "EACCES" || code === "EROFS") {
        throw new BackupError("REQUESTS_UNAVAILABLE");
      }
      throw error;
    }

    ctx.audit({ meta: { outcome: "queued" } });
    return "queued";
  },
});

export type BackupDownload = { body: ReadableStream; size: number; fileName: string };

async function downloadAudit(stamp: string, part: BackupPart): Promise<AuditRecord> {
  const [user, client, requestId] = await Promise.all([
    getCurrentUser(),
    getClientInfo(),
    getRequestId(),
  ]);
  return {
    action: "backup.download",
    entityType: "Backup",
    entityRef: stamp,
    userId: user?.id ?? null,
    userEmail: user?.email ?? null,
    userName: user?.name ?? null,
    ip: client.ip,
    userAgent: client.userAgent,
    requestId,
    meta: { part },
  };
}

export async function openBackupPart(
  stamp: string,
  part: BackupPart,
): Promise<BackupDownload | null> {
  const user = await getCurrentUser();

  if (!user?.isSuperAdmin) {
    const error = new SuperAdminOnlyError();
    // Best-effort: the caller is about to get a 403 either way, and a logger
    // error must not replace that answer with a 500.
    try {
      await writeAudit(prisma, {
        ...(await downloadAudit(stamp, part)),
        result: "FORBIDDEN",
        error: `${error.name}: ${error.message}`,
      });
    } catch (auditError) {
      const log = await getLogger();
      log.error("backup download audit write failed", { stamp, error: auditError });
    }
    throw error;
  }

  const found = await findBackupPart(backupRoot(), stamp, part);
  if (!found) return null;

  // Deliberately NOT best-effort, unlike the denial above: if the row saying who
  // took the whole database cannot be written, the database does not leave.
  await writeAudit(prisma, {
    ...(await downloadAudit(stamp, part)),
    result: "OK",
    meta: { part, bytes: found.size },
  });

  return {
    body: Readable.toWeb(createReadStream(found.path)) as ReadableStream,
    size: found.size,
    fileName: found.fileName,
  };
}
