import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  backupHealth,
  findBackupPart,
  isMounted,
  listBackups,
  readLastRun,
  readRunState,
  REQUEST_FILE,
  STALE_AFTER_MS,
  type BackupEntry,
  type LastRun,
} from "@/modules/backups/catalog";

// ---------------------------------------------------------------------------
// The catalog reads what deploy/backup.sh leaves on disk. Everything here is
// about tolerating a folder the app does not control: half-written files,
// hardlinked copies in several tiers, a status file from a killed run, and a
// URL segment that is trying to be a path.
// ---------------------------------------------------------------------------

let root: string;
let requests: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "mk-backups-"));
  requests = await mkdtemp(path.join(os.tmpdir(), "mk-requests-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(requests, { recursive: true, force: true });
});

async function put(tier: string, name: string, bytes = 10, mtime?: Date) {
  const dir = path.join(root, tier);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, name);
  await writeFile(file, Buffer.alloc(bytes));
  if (mtime) await utimes(file, mtime, mtime);
  return file;
}

describe("listBackups", () => {
  it("returns nothing for a folder that is not there", async () => {
    const missing = path.join(root, "not-mounted");
    expect(await isMounted(missing)).toBe(false);
    expect(await listBackups(missing)).toEqual([]);
  });

  it("folds one backup kept in several tiers into one entry, newest first", async () => {
    const taken = new Date("2026-09-06T02:00:00Z");
    await put("daily", "makhzan-20260906-020000.dump", 2048, taken);
    await put("daily", "makhzan-20260906-020000.dump.sha256", 90);
    await put("daily", "storage-20260906-020000.tar.gz", 512);
    await put("weekly", "makhzan-20260906-020000.dump", 2048, taken);
    await put("daily", "makhzan-20260907-020000.dump", 4096);

    const entries = await listBackups(root);

    expect(await isMounted(root)).toBe(true);
    expect(entries.map((e) => e.stamp)).toEqual(["20260907-020000", "20260906-020000"]);
    expect(entries[1]).toEqual({
      stamp: "20260906-020000",
      takenAt: taken,
      tiers: ["daily", "weekly"],
      dbBytes: 2048,
      filesBytes: 512,
      hasChecksum: true,
    });
    expect(entries[0]).toMatchObject({
      tiers: ["daily"],
      dbBytes: 4096,
      filesBytes: null,
      hasChecksum: false,
    });
  });

  it("lists manual backups and ignores half-written and unrelated files", async () => {
    await put("manual", "makhzan-20260912-143000.dump");
    await put("daily", "makhzan-20260912-020000.dump.part");
    await put("daily", "notes.txt");

    const entries = await listBackups(root);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ stamp: "20260912-143000", tiers: ["manual"] });
  });
});

describe("findBackupPart", () => {
  it("finds the database dump and the files archive by stamp", async () => {
    const dump = await put("weekly", "makhzan-20260906-020000.dump", 300);
    const tar = await put("weekly", "storage-20260906-020000.tar.gz", 200);

    expect(await findBackupPart(root, "20260906-020000", "db")).toEqual({
      path: dump,
      size: 300,
      fileName: "makhzan-20260906-020000.dump",
    });
    expect(await findBackupPart(root, "20260906-020000", "files")).toEqual({
      path: tar,
      size: 200,
      fileName: "storage-20260906-020000.tar.gz",
    });
  });

  it("refuses anything that is not a stamp, so a URL can never name a path", async () => {
    await put("daily", "makhzan-20260906-020000.dump");
    for (const bad of [
      "../daily/makhzan-20260906-020000",
      "20260906-02000",
      "20260906-020000/..",
      "",
    ]) {
      expect(await findBackupPart(root, bad, "db")).toBeNull();
    }
  });

  it("returns null for a stamp with no file", async () => {
    expect(await findBackupPart(root, "20260101-020000", "db")).toBeNull();
  });
});

describe("readLastRun", () => {
  it("parses the status file backup.sh writes", async () => {
    await writeFile(
      path.join(root, "last-run.json"),
      JSON.stringify({
        status: "failed",
        trigger: "manual",
        requestedBy: "owner@example.test",
        startedAt: "2026-09-12T14:30:00+00:00",
        finishedAt: "2026-09-12T14:30:05+00:00",
        file: null,
        bytes: null,
        error: "dump failed verification",
      }),
    );

    expect(await readLastRun(root)).toEqual({
      status: "failed",
      trigger: "manual",
      requestedBy: "owner@example.test",
      startedAt: new Date("2026-09-12T14:30:00Z"),
      finishedAt: new Date("2026-09-12T14:30:05Z"),
      file: null,
      bytes: null,
      error: "dump failed verification",
    });
  });

  it("treats a missing or corrupt status file as no information", async () => {
    expect(await readLastRun(root)).toBeNull();
    await writeFile(path.join(root, "last-run.json"), "{not json");
    expect(await readLastRun(root)).toBeNull();
    await writeFile(path.join(root, "last-run.json"), JSON.stringify({ status: "maybe" }));
    expect(await readLastRun(root)).toBeNull();
  });
});

describe("readRunState", () => {
  const now = new Date("2026-09-12T15:00:00Z");

  it("is idle with nothing on disk", async () => {
    expect(await readRunState(root, requests, now)).toBe("idle");
  });

  it("is queued while a request waits to be picked up", async () => {
    await writeFile(path.join(requests, REQUEST_FILE), "{}");
    expect(await readRunState(root, requests, now)).toBe("queued");
  });

  it("is running while a fresh running.json exists, even with a request queued", async () => {
    await writeFile(path.join(requests, REQUEST_FILE), "{}");
    await writeFile(
      path.join(root, "running.json"),
      JSON.stringify({ startedAt: "2026-09-12T14:59:00Z" }),
    );
    expect(await readRunState(root, requests, now)).toBe("running");
  });

  it("ignores a running.json left behind by a run killed hours ago", async () => {
    await writeFile(
      path.join(root, "running.json"),
      JSON.stringify({ startedAt: "2026-09-12T09:00:00Z" }),
    );
    expect(await readRunState(root, requests, now)).toBe("idle");
  });
});

describe("backupHealth", () => {
  const now = new Date("2026-09-12T15:00:00Z");
  const entry = (takenAt: Date): BackupEntry => ({
    stamp: "20260912-020000",
    takenAt,
    tiers: ["daily"],
    dbBytes: 1,
    filesBytes: null,
    hasChecksum: true,
  });
  const run = (status: LastRun["status"], finishedAt: Date): LastRun => ({
    status,
    trigger: "scheduled",
    requestedBy: null,
    startedAt: finishedAt,
    finishedAt,
    file: null,
    bytes: null,
    error: status === "failed" ? "boom" : null,
  });

  it("is unmounted when the app cannot see the folder", () => {
    expect(backupHealth({ mounted: false, entries: [], lastRun: null, now })).toBe("unmounted");
  });

  it("is empty when the folder has no backups", () => {
    expect(backupHealth({ mounted: true, entries: [], lastRun: null, now })).toBe("empty");
  });

  it("is ok with a backup from last night", () => {
    const takenAt = new Date(now.getTime() - 13 * 3600_000);
    expect(backupHealth({ mounted: true, entries: [entry(takenAt)], lastRun: null, now })).toBe("ok");
  });

  it("is stale once the newest backup is older than 26 hours", () => {
    const takenAt = new Date(now.getTime() - STALE_AFTER_MS - 1000);
    expect(backupHealth({ mounted: true, entries: [entry(takenAt)], lastRun: null, now })).toBe("stale");
  });

  it("is failed when the last run failed after the newest backup", () => {
    expect(
      backupHealth({
        mounted: true,
        entries: [entry(new Date("2026-09-11T02:00:00Z"))],
        lastRun: run("failed", new Date("2026-09-12T02:00:30Z")),
        now,
      }),
    ).toBe("failed");
  });

  it("is failed, not empty, when the very first run failed", () => {
    expect(
      backupHealth({ mounted: true, entries: [], lastRun: run("failed", now), now }),
    ).toBe("failed");
  });

  it("is ok when a backup succeeded after the failure", () => {
    expect(
      backupHealth({
        mounted: true,
        entries: [entry(new Date("2026-09-12T14:00:00Z"))],
        lastRun: run("failed", new Date("2026-09-12T02:00:30Z")),
        now,
      }),
    ).toBe("ok");
  });
});
