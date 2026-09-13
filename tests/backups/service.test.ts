import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { REQUEST_FILE } from "@/modules/backups/catalog";
import {
  BackupError,
  getBackupsOverview,
  openBackupPart,
  requestBackupNow,
  SuperAdminOnlyError,
} from "@/modules/backups/service";

// ---------------------------------------------------------------------------
// Three promises: seeing backups takes `backups:read`; pressing "Back up now"
// leaves exactly one request and a record of who pressed it; and a download —
// the whole company's books leaving the server — is super-admin-only and never
// happens without an audit row saying who took it.
// ---------------------------------------------------------------------------

const STAMP = "20260912-020000";
const DUMP_BYTES = "PGDMP-fake-dump-bytes"; // 21 bytes

let root: string;
let requests: string;
const saved = {
  root: process.env.BACKUP_ROOT,
  requests: process.env.BACKUP_REQUESTS_DIR,
};

function restoreEnv(key: "BACKUP_ROOT" | "BACKUP_REQUESTS_DIR", value: string | undefined) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

beforeEach(async () => {
  await resetDb();
  root = await mkdtemp(path.join(os.tmpdir(), "mk-backups-svc-"));
  requests = await mkdtemp(path.join(os.tmpdir(), "mk-requests-svc-"));
  process.env.BACKUP_ROOT = root;
  process.env.BACKUP_REQUESTS_DIR = requests;
});

afterEach(async () => {
  restoreEnv("BACKUP_ROOT", saved.root);
  restoreEnv("BACKUP_REQUESTS_DIR", saved.requests);
  await rm(root, { recursive: true, force: true });
  await rm(requests, { recursive: true, force: true });
});

async function seedBackup() {
  await mkdir(path.join(root, "daily"), { recursive: true });
  await writeFile(path.join(root, "daily", `makhzan-${STAMP}.dump`), DUMP_BYTES);
}

function auditRows(action: string) {
  return prisma.auditLog.findMany({ where: { action }, orderBy: { at: "asc" } });
}

describe("getBackupsOverview", () => {
  it("requires backups:read", async () => {
    await asUser([]);
    await expect(getBackupsOverview()).rejects.toThrow(ForbiddenError);
  });

  it("lists backups, and offers downloads only to a super admin", async () => {
    await seedBackup();

    await asUser(["backups:read"]);
    const overview = await getBackupsOverview();
    expect(overview).toMatchObject({ mounted: true, runState: "idle", canDownload: false });
    expect(overview.entries.map((e) => e.stamp)).toEqual([STAMP]);

    await asSuperAdmin();
    expect((await getBackupsOverview()).canDownload).toBe(true);
  });

  it("says the folder is unmounted rather than showing an empty list", async () => {
    process.env.BACKUP_ROOT = path.join(root, "not-mounted");
    await asUser(["backups:read"]);
    expect(await getBackupsOverview()).toMatchObject({
      mounted: false,
      health: "unmounted",
      entries: [],
      runState: "idle",
    });
  });
});

describe("requestBackupNow", () => {
  it("drops one request naming who asked, and audits it", async () => {
    const viewer = await asUser(["backups:read"], { email: "owner@example.test" });

    expect(await requestBackupNow({})).toBe("queued");

    const request = JSON.parse(await readFile(path.join(requests, REQUEST_FILE), "utf8"));
    expect(request.requestedBy).toBe("owner@example.test");
    const rows = await auditRows("backup.request");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      result: "OK",
      userId: viewer.id,
      entityType: "Backup",
      meta: { outcome: "queued" },
    });
  });

  it("does not queue a second request on top of the first", async () => {
    await asUser(["backups:read"]);
    await requestBackupNow({});
    expect(await requestBackupNow({})).toBe("already-queued");
  });

  it("does not queue while a backup is running", async () => {
    await writeFile(
      path.join(root, "running.json"),
      JSON.stringify({ startedAt: new Date().toISOString() }),
    );
    await asUser(["backups:read"]);

    expect(await requestBackupNow({})).toBe("running");
    await expect(readFile(path.join(requests, REQUEST_FILE))).rejects.toThrow();
  });

  it("is refused, and recorded, without the permission", async () => {
    await asUser([]);

    await expect(requestBackupNow({})).rejects.toThrow(ForbiddenError);

    expect((await auditRows("backup.request"))[0]).toMatchObject({ result: "FORBIDDEN" });
    await expect(readFile(path.join(requests, REQUEST_FILE))).rejects.toThrow();
  });

  it("reports a server that has no requests folder", async () => {
    process.env.BACKUP_REQUESTS_DIR = path.join(requests, "missing");
    await asUser(["backups:read"]);
    await expect(requestBackupNow({})).rejects.toThrow(BackupError);
  });
});

describe("openBackupPart", () => {
  it("is super-admin-only, even for someone who can see the page", async () => {
    await seedBackup();
    await asUser(["backups:read"]);

    await expect(openBackupPart(STAMP, "db")).rejects.toThrow(SuperAdminOnlyError);

    expect((await auditRows("backup.download"))[0]).toMatchObject({
      result: "FORBIDDEN",
      entityRef: STAMP,
    });
  });

  it("streams the dump to a super admin and records who took it", async () => {
    await seedBackup();
    const admin = await asSuperAdmin();

    const file = await openBackupPart(STAMP, "db");

    expect(file).not.toBeNull();
    expect(file!.fileName).toBe(`makhzan-${STAMP}.dump`);
    expect(file!.size).toBe(21);
    expect(await new Response(file!.body).text()).toBe(DUMP_BYTES);
    expect((await auditRows("backup.download"))[0]).toMatchObject({
      result: "OK",
      userId: admin.id,
      entityType: "Backup",
      entityRef: STAMP,
      meta: { part: "db", bytes: 21 },
    });
  });

  it("returns null for a backup that is not there, and records no download", async () => {
    await asSuperAdmin();
    expect(await openBackupPart(STAMP, "files")).toBeNull();
    expect(await openBackupPart("../../etc/passwd", "db")).toBeNull();
    expect(await auditRows("backup.download")).toHaveLength(0);
  });
});
