import "dotenv/config";
import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
// ever removes files that have no row, and only in the `attachment/` and
// `thumb/` namespaces — the two an Attachment row can point at.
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
//
// `import/` is swept on a DIFFERENT RULE, and it has to be. An uploaded
// spreadsheet has no row anywhere — the wizard is stateless (spec D48) and
// re-reads the file from its path at every step — so by reachability every one
// of them is an orphan, including the one somebody is halfway through mapping.
// Age is the only thing that distinguishes those two, so `import/` is swept by
// mtime against IMPORT_FILE_TTL_MS and never by `reconcile`.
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

/**
 * How long an uploaded import file lives. Duplicated from lib/storage/config.ts
 * rather than imported: this script runs under tsx with no bundler and no path
 * aliases, the way every other file in prisma/ does.
 */
const IMPORT_FILE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Which import uploads are past their life, given each file's mtime.
 *
 * Pure and exported for the same reason `reconcile` is: the rule that decides
 * what gets deleted should be testable without a clock or a disk. The
 * comparison is `>=` on purpose — a file exactly at the boundary is expired,
 * because the alternative is a file that survives one sweep for a millisecond.
 */
export function expired<T extends { path: string; modified: Date }>(
  files: readonly T[],
  now: Date,
  ttlMs: number = IMPORT_FILE_TTL_MS,
): T[] {
  return files.filter((file) => now.getTime() - file.modified.getTime() >= ttlMs);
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

/** The two columns an Attachment row can point a file at. */
type ReferencedRow = { path: string; thumbPath: string | null };

/**
 * Match what is on disk against what the database says should be there.
 *
 * Exported and pure so the one rule that would be expensive to get wrong is
 * testable without a filesystem: a thumbnail IS referenced, by `thumbPath`, and
 * a sweep that only knew about `path` would report every one of them as an
 * orphan and — with --delete — remove the lot.
 *
 * The two directions are not symmetrical. A file with no row is collectable
 * clutter; a row with no file is a broken download and never deletable. A
 * MISSING THUMBNAIL is neither: every reader falls back to the full-size file,
 * so it is not the broken download this report exists to surface.
 */
export function reconcile<T extends ReferencedRow>(
  onDisk: readonly string[],
  rows: readonly T[],
): { filesWithoutRow: string[]; rowsWithoutFile: T[] } {
  const known = new Set<string>();
  for (const row of rows) {
    known.add(row.path);
    if (row.thumbPath) known.add(row.thumbPath);
  }
  const present = new Set(onDisk);

  return {
    filesWithoutRow: onDisk.filter((file) => !known.has(file)),
    rowsWithoutFile: rows.filter((row) => !present.has(row.path)),
  };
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

    // BOTH namespaces and BOTH columns. An attachment row can own two files —
    // the upload and the small square copy made for list rows — and a sweep
    // that knew only about `path` would find every thumbnail unreferenced and,
    // with --delete, remove the lot.
    const [onDisk, rows] = await Promise.all([
      Promise.all([
        walk(path.join(root, "attachment"), root),
        walk(path.join(root, "thumb"), root),
      ]).then(([files, thumbs]) => [...files, ...thumbs]),
      prisma.attachment.findMany({
        select: {
          id: true,
          path: true,
          thumbPath: true,
          originalName: true,
          entityType: true,
          entityId: true,
        },
      }),
    ]);

    const { filesWithoutRow, rowsWithoutFile } = reconcile(onDisk, rows);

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
    await sweepOrphans(root, filesWithoutRow, shouldDelete);

    // --- import uploads: collectable by age ---------------------------------
    await sweepImports(root, shouldDelete);
  } finally {
    await prisma.$disconnect();
  }
}

async function sweepOrphans(
  root: string,
  filesWithoutRow: readonly string[],
  shouldDelete: boolean,
): Promise<void> {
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
}

/**
 * The `import/` namespace, swept by AGE rather than by reachability.
 *
 * Nothing in the database points at these files — that is the design (D48), not
 * a leak — so `reconcile` would call every one of them an orphan, including the
 * one somebody is halfway through mapping in another tab. The mtime is the only
 * thing that tells those apart.
 */
async function sweepImports(root: string, shouldDelete: boolean): Promise<void> {
  const paths = await walk(path.join(root, "import"), root);

  const files: { path: string; modified: Date; size: number }[] = [];
  for (const file of paths) {
    const info = await stat(path.join(root, file)).catch(() => null);
    if (info) files.push({ path: file, modified: info.mtime, size: info.size });
  }

  const stale = expired(files, new Date());

  console.log("");
  console.log(`import uploads : ${files.length} on disk, ${stale.length} past 24h`);
  if (stale.length === 0) return;

  const bytes = stale.reduce((total, file) => total + file.size, 0);
  for (const file of stale) console.log(`    ${file.path}`);

  if (!shouldDelete) {
    console.log(`\n  Re-run with --delete to remove them (${formatBytes(bytes)}).`);
    return;
  }

  for (const file of stale) await rm(path.join(root, file.path), { force: true });
  console.log(`\n✓ removed ${stale.length} import upload(s), ${formatBytes(bytes)}`);
}

// Only when run as a script. `reconcile` is imported by tests, and a module
// that connects to a database and walks a disk merely because someone imported
// one pure function from it is a module that cannot be tested.
const entry = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (entry === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
