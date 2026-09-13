import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

// ---------------------------------------------------------------------------
// Read-only view of the folder deploy/backup.sh writes. No auth and no env here:
// every function takes the root it reads, so the service decides WHERE and WHO,
// and this decides only WHAT is on disk.
//
// The folder is mounted read-only into the app container and is owned by the
// host's cron job, so everything below expects to find a mess: `.part` files
// mid-run, the same backup hardlinked into three tiers, a status file from a run
// that was killed, and nothing at all on a machine where the mount is missing.
// ---------------------------------------------------------------------------

export const BACKUP_TIERS = ["daily", "weekly", "monthly", "manual"] as const;
export type BackupTier = (typeof BACKUP_TIERS)[number];
export type BackupPart = "db" | "files";
export type RunState = "idle" | "queued" | "running";
export type BackupHealth = "ok" | "stale" | "failed" | "empty" | "unmounted";

/** The backup's identity: `date +%Y%m%d-%H%M%S` from backup.sh. */
export const STAMP_RE = /^\d{8}-\d{6}$/;
const DUMP_RE = /^makhzan-(\d{8}-\d{6})\.dump$/;

/** A nightly job that is a couple of hours late is not yet an alarm. */
export const STALE_AFTER_MS = 26 * 60 * 60 * 1000;
/** A running.json older than this belongs to a run that was killed. */
export const RUNNING_STALE_MS = 3 * 60 * 60 * 1000;
/** Dropped by the app, consumed by deploy/backup-request.sh. */
export const REQUEST_FILE = "backup-now.json";

export type BackupEntry = {
  stamp: string;
  /** The dump's mtime — correct whatever timezone the host's `date` used. */
  takenAt: Date;
  /** Every tier holding this backup; a Sunday dump is daily AND weekly. */
  tiers: BackupTier[];
  dbBytes: number;
  /** The storage tar from the same run; null before storage existed. */
  filesBytes: number | null;
  hasChecksum: boolean;
};

export type LastRun = {
  status: "ok" | "failed";
  trigger: "scheduled" | "manual";
  requestedBy: string | null;
  startedAt: Date;
  finishedAt: Date;
  file: string | null;
  bytes: number | null;
  error: string | null;
};

export function partFileName(stamp: string, part: BackupPart): string {
  return part === "db" ? `makhzan-${stamp}.dump` : `storage-${stamp}.tar.gz`;
}

async function statFile(file: string) {
  try {
    const info = await stat(file);
    return info.isFile() ? info : null;
  } catch {
    return null;
  }
}

export async function isMounted(root: string): Promise<boolean> {
  try {
    return (await stat(root)).isDirectory();
  } catch {
    return false;
  }
}

export async function listBackups(root: string): Promise<BackupEntry[]> {
  const byStamp = new Map<string, BackupEntry>();

  for (const tier of BACKUP_TIERS) {
    const dir = path.join(/*turbopackIgnore: true*/root, tier);
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      continue; // a tier that doesn't exist yet is not an error
    }

    for (const name of names) {
      const stamp = DUMP_RE.exec(name)?.[1];
      if (!stamp) continue;

      // Hardlinks: the weekly copy IS the daily one, so it is one backup kept
      // twice, not two backups.
      const existing = byStamp.get(stamp);
      if (existing) {
        existing.tiers.push(tier);
        continue;
      }

      const dump = await statFile(path.join(/*turbopackIgnore: true*/dir, name));
      if (!dump) continue;
      const files = await statFile(path.join(/*turbopackIgnore: true*/dir, partFileName(stamp, "files")));
      const checksum = await statFile(path.join(/*turbopackIgnore: true*/dir, `${name}.sha256`));

      byStamp.set(stamp, {
        stamp,
        takenAt: dump.mtime,
        tiers: [tier],
        dbBytes: dump.size,
        filesBytes: files?.size ?? null,
        hasChecksum: checksum !== null,
      });
    }
  }

  return [...byStamp.values()].sort((a, b) => b.stamp.localeCompare(a.stamp));
}

/**
 * Resolve one downloadable file. The stamp comes from a URL, so it is matched
 * against STAMP_RE before it goes anywhere near `path.join`: the only names this
 * can ever build are the two fixed shapes in `partFileName`.
 */
export async function findBackupPart(
  root: string,
  stamp: string,
  part: BackupPart,
): Promise<{ path: string; size: number; fileName: string } | null> {
  if (!STAMP_RE.test(stamp)) return null;
  const fileName = partFileName(stamp, part);

  for (const tier of BACKUP_TIERS) {
    const full = path.join(/*turbopackIgnore: true*/root, tier, fileName);
    const info = await statFile(full);
    if (info) return { path: full, size: info.size, fileName };
  }
  return null;
}

async function readJson(file: string): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = JSON.parse(await readFile(file, "utf8"));
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function toDate(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

export async function readLastRun(root: string): Promise<LastRun | null> {
  const raw = await readJson(path.join(/*turbopackIgnore: true*/root, "last-run.json"));
  if (!raw) return null;

  const startedAt = toDate(raw.startedAt);
  const finishedAt = toDate(raw.finishedAt);
  if ((raw.status !== "ok" && raw.status !== "failed") || !startedAt || !finishedAt) {
    return null;
  }

  return {
    status: raw.status,
    trigger: raw.trigger === "manual" ? "manual" : "scheduled",
    requestedBy: nonEmpty(raw.requestedBy),
    startedAt,
    finishedAt,
    file: nonEmpty(raw.file),
    bytes: typeof raw.bytes === "number" ? raw.bytes : null,
    error: nonEmpty(raw.error),
  };
}

export async function readRunState(
  root: string,
  requestsDir: string,
  now: Date = new Date(),
): Promise<RunState> {
  const running = await readJson(path.join(/*turbopackIgnore: true*/root, "running.json"));
  const startedAt = toDate(running?.startedAt);
  if (startedAt && now.getTime() - startedAt.getTime() < RUNNING_STALE_MS) return "running";

  if (await statFile(path.join(/*turbopackIgnore: true*/requestsDir, REQUEST_FILE))) return "queued";
  return "idle";
}

export function backupHealth({
  mounted,
  entries,
  lastRun,
  now,
}: {
  mounted: boolean;
  entries: BackupEntry[];
  lastRun: LastRun | null;
  now: Date;
}): BackupHealth {
  if (!mounted) return "unmounted";

  const newest = entries.reduce<Date | null>(
    (latest, entry) => (!latest || entry.takenAt > latest ? entry.takenAt : latest),
    null,
  );

  // A failure only matters if nothing has succeeded since.
  if (lastRun?.status === "failed" && (!newest || lastRun.finishedAt > newest)) return "failed";
  if (!newest) return "empty";
  return now.getTime() - newest.getTime() > STALE_AFTER_MS ? "stale" : "ok";
}
