import "dotenv/config";
import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client";

// ---------------------------------------------------------------------------
// The orphan sweep (spec §6.3.3 item 2).
//
// `Attachment` rows and the bytes under STORAGE_ROOT are two stores that can
// drift apart, in both directions, and nothing else reconciles them:
//
//   FILE WITHOUT A ROW — a rollback that lost its cleanup, a restore that put
//   back a newer tar than the dump, or a parent deleted before
//   `deleteAttachmentsFor` is wired in (§6.3.3 item 1). Harmless but it grows,
//   and it is the half that quietly fills a disk.
//
//   ROW WITHOUT A FILE — the serious direction. The row renders as a download
//   link that 404s, which is how somebody finds out during an audit that the
//   customs declaration is gone. Never deletable by this script: a row is the
//   only record that the file ever existed, and the fix is a restore, not a
//   tidy-up.
//
// DEFAULT IS READ-ONLY. Deleting files on a hunch is how a restore-in-progress
// becomes a data-loss incident: run it, read it, then decide. `--delete` only
// ever removes files that have no row, and only in the `attachment/` namespace.
//
// Run it BEFORE the first restore drill that includes storage — that is when
// the two halves coming from different moments first becomes visible.
//
//   pnpm storage:sweep            # report only
//   pnpm storage:sweep --delete   # also remove files that have no row
//
// Branding files (`org/`) are deliberately not swept: they are columns on
// Organization, not rows in Attachment, so every one of them would look like an
// orphan to this script. `clearBranding` already removes the old bytes.
// ---------------------------------------------------------------------------

const STORAGE_ROOT =
  process.env.STORAGE_ROOT ??
  (process.env.NODE_ENV === "production" ? "/app/storage" : "storage");

/** Every file under `dir`, as paths relative to STORAGE_ROOT, POSIX-separated. */
async function walk(dir: string, root: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    // A store with nothing in it yet is not an error.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }

  const found: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await walk(full, root)));
    } else if (entry.isFile()) {
      found.push(path.relative(root, full).split(path.sep).join("/"));
    }
  }
  return found;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

async function main() {
  const shouldDelete = process.argv.includes("--delete");
  const root = path.resolve(STORAGE_ROOT);

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });

  try {
    console.log(`storage root : ${root}`);
    console.log(`mode         : ${shouldDelete ? "DELETE orphaned files" : "report only"}\n`);

    const [onDisk, rows] = await Promise.all([
      walk(path.join(root, "attachment"), root),
      prisma.attachment.findMany({
        select: { id: true, path: true, originalName: true, entityType: true, entityId: true },
      }),
    ]);

    const known = new Set(rows.map((row) => row.path));
    const present = new Set(onDisk);

    const filesWithoutRow = onDisk.filter((file) => !known.has(file));
    const rowsWithoutFile = rows.filter((row) => !present.has(row.path));

    console.log(`files on disk : ${onDisk.length}`);
    console.log(`attachment rows: ${rows.length}\n`);

    // --- rows with no file: report, never touch -----------------------------
    if (rowsWithoutFile.length === 0) {
      console.log("✓ every attachment row has its bytes");
    } else {
      console.log(`✗ ${rowsWithoutFile.length} row(s) point at a MISSING file:`);
      for (const row of rowsWithoutFile) {
        console.log(
          `    ${row.id}  ${row.entityType}/${row.entityId}  ${row.originalName}  → ${row.path}`,
        );
      }
      console.log(
        "\n  These are broken downloads, not clutter. Restore the files from a\n" +
          "  backup taken at the same moment as the database; do not delete the rows.",
      );
    }

    // --- files with no row: collectable -------------------------------------
    console.log("");
    if (filesWithoutRow.length === 0) {
      console.log("✓ no orphaned files on disk");
      return;
    }

    let bytes = 0;
    for (const file of filesWithoutRow) {
      const info = await stat(path.join(root, file)).catch(() => null);
      if (info) bytes += info.size;
    }

    console.log(
      `${filesWithoutRow.length} file(s) with no row, ${formatBytes(bytes)} total:`,
    );
    for (const file of filesWithoutRow) console.log(`    ${file}`);

    if (!shouldDelete) {
      console.log("\n  Re-run with --delete to remove them.");
      return;
    }

    let removed = 0;
    for (const file of filesWithoutRow) {
      await rm(path.join(root, file), { force: true });
      removed += 1;
    }
    console.log(`\n✓ removed ${removed} file(s), reclaiming ${formatBytes(bytes)}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
