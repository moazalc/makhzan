import { execFile, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// The backups page believes whatever deploy/backup.sh writes, so the script's
// status files are a contract and are tested against the REAL script, in local
// mode, dumping the real test database. A mocked shell would prove nothing about
// the one thing that matters: that a failed 2 AM run actually says it failed.
// ---------------------------------------------------------------------------

const REPO = path.resolve(import.meta.dirname, "../..");
const BACKUP = path.join(REPO, "deploy/backup.sh");
const REQUEST = path.join(REPO, "deploy/backup-request.sh");

const HAS_TOOLS =
  spawnSync("sh", ["-c", "command -v pg_dump && command -v pg_restore && command -v flock"])
    .status === 0;

function run(script: string, env: Record<string, string>) {
  return new Promise<{ code: number; stderr: string }>((resolve) => {
    execFile(
      script,
      {
        // A minimal environment on purpose: the script must work from what the
        // test passes, not from whatever the developer's shell happens to export.
        env: {
          NODE_ENV: "test",
          PATH: process.env.PATH ?? "",
          HOME: process.env.HOME ?? "",
          ...env,
        },
      },
      (error, _stdout, stderr) => {
        const code = error ? Number((error as { code?: number }).code ?? 1) : 0;
        resolve({ code, stderr });
      },
    );
  });
}

async function waitFor(check: () => boolean, ms = 3000) {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe.skipIf(!HAS_TOOLS)("deploy/backup.sh status files", () => {
  let root: string;
  let requests: string;
  let holder: ChildProcess | null = null;

  const base = () => ({
    MAKHZAN_BACKUP_MODE: "local",
    BACKUP_ROOT: root,
    DATABASE_URL: process.env.DATABASE_URL ?? "",
    STORAGE_DIR: path.join(root, "no-storage"),
  });
  const lastRun = async () =>
    JSON.parse(await readFile(path.join(root, "last-run.json"), "utf8"));

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "mk-backup-script-"));
    requests = await mkdtemp(path.join(os.tmpdir(), "mk-backup-requests-"));
  });

  afterEach(async () => {
    holder?.kill();
    holder = null;
    await rm(root, { recursive: true, force: true });
    await rm(requests, { recursive: true, force: true });
  });

  it("records a successful scheduled run and removes running.json", async () => {
    const { code, stderr } = await run(BACKUP, base());
    expect(code, stderr).toBe(0);

    const daily = await readdir(path.join(root, "daily"));
    const dump = daily.find((name) => /^makhzan-\d{8}-\d{6}\.dump$/.test(name));
    expect(dump).toBeDefined();
    expect(await lastRun()).toMatchObject({
      status: "ok",
      trigger: "scheduled",
      requestedBy: null,
      file: dump,
      error: null,
    });
    expect(existsSync(path.join(root, "running.json"))).toBe(false);
  }, 60_000);

  it("keeps a manual run in its own tier so it never pushes out a nightly one", async () => {
    const { code, stderr } = await run(BACKUP, {
      ...base(),
      MAKHZAN_BACKUP_TRIGGER: "manual",
      MAKHZAN_BACKUP_REQUESTED_BY: "owner@example.test",
    });
    expect(code, stderr).toBe(0);

    const manual = await readdir(path.join(root, "manual"));
    expect(manual.some((name) => name.endsWith(".dump"))).toBe(true);
    expect(await readdir(path.join(root, "daily"))).toEqual([]);
    expect(await lastRun()).toMatchObject({
      status: "ok",
      trigger: "manual",
      requestedBy: "owner@example.test",
    });
  }, 60_000);

  it("records a failure, without leaking the connection string", async () => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    url.pathname = "/makhzan_test_does_not_exist";
    const { code } = await run(BACKUP, { ...base(), DATABASE_URL: url.toString() });
    expect(code).not.toBe(0);

    const status = await lastRun();
    expect(status).toMatchObject({ status: "failed", file: null, bytes: null });
    expect(status.error).toBeTruthy();
    if (url.password) expect(status.error).not.toContain(url.password);
    expect(existsSync(path.join(root, "running.json"))).toBe(false);
  }, 60_000);

  it("gives up on a run that still holds the lock, without touching the status files", async () => {
    const lock = path.join(root, ".lock");
    holder = spawn("flock", [lock, "sleep", "5"]);
    await waitFor(() => spawnSync("flock", ["-n", lock, "true"]).status !== 0);

    const { code } = await run(BACKUP, { ...base(), LOCK_WAIT: "1" });
    expect(code).toBe(75);
    expect(existsSync(path.join(root, "last-run.json"))).toBe(false);
    expect(existsSync(path.join(root, "running.json"))).toBe(false);
  }, 30_000);

  it("backup-request.sh consumes a queued request and runs a manual backup for it", async () => {
    await writeFile(
      path.join(requests, "backup-now.json"),
      JSON.stringify({ requestedBy: "owner@example.test", requestedAt: new Date().toISOString() }),
    );
    const { code, stderr } = await run(REQUEST, { ...base(), BACKUP_REQUESTS_DIR: requests });
    expect(code, stderr).toBe(0);

    expect(existsSync(path.join(requests, "backup-now.json"))).toBe(false);
    expect(await lastRun()).toMatchObject({
      status: "ok",
      trigger: "manual",
      requestedBy: "owner@example.test",
    });
  }, 60_000);

  it("backup-request.sh does nothing when no request is waiting", async () => {
    const { code } = await run(REQUEST, { ...base(), BACKUP_REQUESTS_DIR: requests });
    expect(code).toBe(0);
    expect(existsSync(path.join(root, "last-run.json"))).toBe(false);
  });
});
