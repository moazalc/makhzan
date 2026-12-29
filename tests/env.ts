// Loads and validates the test environment. Imported by BOTH global-setup.ts
// and setup.ts, and it must run before anything imports `@/lib/prisma` — that
// module reads `process.env.DATABASE_URL` at module load to build the Prisma 7
// driver adapter, so a late load would silently point the suite at the dev DB.
import path from "node:path";
import fs from "node:fs";
import dotenv from "dotenv";

const GROUP = process.env.TEST_GROUP ? `_${process.env.TEST_GROUP}` : "";
const ENV_FILE = path.resolve(import.meta.dirname, "../.env.test");

export function loadTestEnv(): string {
  if (!fs.existsSync(ENV_FILE)) {
    throw new Error(
      `Missing .env.test — copy .env.test.example and point DATABASE_URL at a throwaway database.\n` +
        `  createdb makhzan_test`,
    );
  }

  dotenv.config({ path: ENV_FILE, override: true, quiet: true });

  let url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set by .env.test");
  // Several runs side by side (TEST_GROUP=1, 2…): each gets a database and an
  // upload folder of its own. `migrate deploy` creates the database.
  if (GROUP) {
    const own = new URL(url);
    own.pathname += GROUP;
    url = process.env.DATABASE_URL = own.toString();
  }

  // The guard that matters. resetDb() TRUNCATEs every table, so pointing this
  // suite at the dev or production database would destroy it. Requiring "test"
  // in the database name makes that mistake impossible rather than unlikely.
  const database = new URL(url).pathname.replace(/^\//, "");
  if (!database.includes("test")) {
    throw new Error(
      `Refusing to run: the test database name must contain "test" (got "${database}").\n` +
        `These tests TRUNCATE every table.`,
    );
  }

  // Same reasoning as DATABASE_URL, for the filesystem: the storage tests write
  // and delete REAL files, and `lib/storage` reads STORAGE_ROOT at module load.
  // Forced to a throwaway directory here so a test run can never write into —
  // or delete out of — the working copy's own ./storage.
  process.env.STORAGE_ROOT = TEST_STORAGE_ROOT;

  return url;
}

/** Throwaway upload root for the suite. Emptied at the start of each run. */
export const TEST_STORAGE_ROOT = path.resolve(
  import.meta.dirname,
  `.tmp-storage${GROUP}`,
);
