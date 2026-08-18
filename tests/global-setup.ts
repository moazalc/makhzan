import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { loadTestEnv, TEST_STORAGE_ROOT } from "./env";

// Runs ONCE per `vitest` invocation, before any test file. Brings the test
// database's schema up to date with `prisma/migrations` — the same command
// production uses (`migrate deploy`), so the suite can never pass against a
// schema shape that deployment wouldn't produce.
export default function globalSetup() {
  const url = loadTestEnv();
  const database = new URL(url).pathname.replace(/^\//, "");

  // The filesystem half of `resetDb`. Done once per run rather than per test:
  // the storage tests assert on files they created themselves and clean up
  // after, so the only leftovers this clears are from a run that crashed.
  rmSync(TEST_STORAGE_ROOT, { recursive: true, force: true });

  process.stdout.write(`[tests] migrating ${database}…\n`);

  try {
    execFileSync("npx", ["prisma", "migrate", "deploy"], {
      env: { ...process.env, DATABASE_URL: url },
      stdio: ["ignore", "pipe", "pipe"],
      shell: process.platform === "win32",
    });
  } catch (error) {
    const err = error as { stdout?: Buffer; stderr?: Buffer };
    process.stderr.write(
      `[tests] migrate deploy failed:\n${err.stdout?.toString() ?? ""}${err.stderr?.toString() ?? ""}\n`,
    );
    throw new Error(
      "Could not migrate the test database. Does it exist? `createdb makhzan_test`",
    );
  }

  process.stdout.write(`[tests] schema ready\n`);
}
