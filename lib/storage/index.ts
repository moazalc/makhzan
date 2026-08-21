import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { NAMESPACE_RULES, formatBytes, type Namespace } from "./config";
import { SNIFF_BYTES, sniff } from "./sniff";

/**
 * Where the bytes live. A mounted volume, never the container's writable layer:
 * `docker compose up --build` replaces that layer and would take every uploaded
 * invoice with it. See docker-compose.yml's `./storage:/app/storage` bind.
 *
 * Under the one-container-per-client deployment in DEPLOY.md, each client's
 * container mounts its OWN directory here. The tenant boundary is therefore the
 * mount itself, not a path prefix inside a shared tree: there is no directory
 * one client's process could traverse to reach another's files, because the
 * other client's files are not in its filesystem at all.
 *
 * Relative in development so a checkout works with no env var (resolved against
 * cwd by `path.resolve`); absolute in the image, where the mount point is fixed.
 */
export const STORAGE_ROOT =
  process.env.STORAGE_ROOT ??
  (process.env.NODE_ENV === "production" ? "/app/storage" : "storage");

// ---------------------------------------------------------------------------
// The file store. Four operations — put, open, remove, absolute — and nothing
// above this module ever names a directory.
//
// Local disk, not S3/MinIO. At the scale this app deploys at (one container per
// client, single VPS, single-digit GB per client per year) an object store buys
// nothing and costs a second thing to back up: a restore then has to put the
// database and the files back to the SAME moment, and "invoice rows from
// Tuesday, invoice PDFs from Monday" is a broken financial record. One tar
// beside one pg_dump is the version that can be got right (deploy/backup.sh).
//
// The interface is the escape hatch. If this ever runs on more than one machine
// the disk becomes unusable — two app servers cannot share it — and an S3
// driver goes behind these same four functions with nothing above them
// changing. That day is a hosting decision, not a storage one.
// ---------------------------------------------------------------------------

export class StorageError extends Error {
  constructor(
    /** A short CODE the UI localizes, per the architecture's error convention. */
    readonly code:
      | "FILE_REQUIRED"
      | "FILE_TOO_LARGE"
      | "FILE_TYPE_NOT_ALLOWED"
      | "FILE_UNREADABLE",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "StorageError";
  }
}

export type StoredFile = {
  /** Relative to STORAGE_ROOT. This is what goes in the database. */
  path: string;
  mime: string;
  size: number;
  originalName: string;
  /** sha256 of the bytes — lets a caller notice it just stored a duplicate. */
  digest: string;
};

/**
 * Validate and store one uploaded file.
 *
 * Every check here re-does one the browser already did, on the real bytes:
 * `File.size` and `File.type` arrive from the client and neither is evidence of
 * anything. The stored MIME is the SNIFFED one, so the type this file is later
 * served with cannot be chosen by whoever uploaded it.
 */
export async function put(
  namespace: Namespace,
  file: File,
  /**
   * Narrows the accepted types below the namespace's own list, for a caller
   * that takes less than the namespace allows — the products Documents card,
   * which is PDF-only so that a photo can never be filed as a document.
   *
   * Checked against the SNIFFED type together with the namespace rule, never
   * instead of it: a list passed here can only ever remove types, and a caller
   * that passes something wider gets no wider.
   */
  allow?: readonly string[],
): Promise<StoredFile> {
  const rule = NAMESPACE_RULES[namespace];

  if (!file || file.size === 0) throw new StorageError("FILE_REQUIRED");
  // Checked against the declared size first — cheap, and refuses a 200 MB
  // upload before reading it into memory.
  if (file.size > rule.maxBytes) {
    throw new StorageError(
      "FILE_TOO_LARGE",
      `${formatBytes(file.size)} exceeds the ${formatBytes(rule.maxBytes)} limit`,
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  // …then against the bytes actually received, because `File.size` is a claim.
  if (bytes.byteLength > rule.maxBytes) {
    throw new StorageError("FILE_TOO_LARGE");
  }

  const sniffed = sniff(bytes.subarray(0, SNIFF_BYTES));
  if (!sniffed) throw new StorageError("FILE_UNREADABLE");
  if (!rule.mimes.includes(sniffed.mime)) {
    throw new StorageError("FILE_TYPE_NOT_ALLOWED", sniffed.mime);
  }
  if (allow && !allow.includes(sniffed.mime)) {
    throw new StorageError("FILE_TYPE_NOT_ALLOWED", sniffed.mime);
  }

  // The name on disk is ours: a random id plus the extension implied by the
  // sniffed type. The client's filename is never used to build a path — that is
  // the traversal vector — and is kept as metadata instead. Dated folders keep
  // any one directory small enough to list.
  const now = new Date();
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const relative = path.posix.join(
    namespace,
    yyyy,
    mm,
    `${randomUUID()}.${sniffed.ext}`,
  );

  const target = resolveInsideRoot(relative);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes, { flag: "wx" }); // wx: never clobber

  return {
    path: relative,
    mime: sniffed.mime,
    size: bytes.byteLength,
    originalName: safeName(file.name),
    digest: createHash("sha256").update(bytes).digest("hex"),
  };
}

/**
 * Open a stored file for streaming. Returns null when the row points at a file
 * that is no longer on disk — a restore that brought back the database without
 * the storage volume, which the caller should render as a missing file rather
 * than a 500.
 */
export async function open(
  relative: string,
): Promise<{ body: ReadableStream; size: number } | null> {
  const target = resolveInsideRoot(relative);

  let size: number;
  try {
    const info = await stat(target);
    if (!info.isFile()) return null;
    size = info.size;
  } catch {
    return null;
  }

  // Node stream → web stream: a Route Handler's Response body is a web stream,
  // and this keeps a 10 MB PDF from being buffered whole to send it.
  const body = Readable.toWeb(createReadStream(target)) as ReadableStream;
  return { body, size };
}

/**
 * Delete a stored file. Missing is success: the caller is deleting the database
 * row in the same breath, and refusing to do that because the bytes already
 * vanished would leave a row pointing at nothing forever.
 */
export async function remove(relative: string): Promise<void> {
  await rm(resolveInsideRoot(relative), { force: true });
}

/** Absolute path of a stored file. For scripts and the backup runbook only. */
export function absolute(relative: string): string {
  return resolveInsideRoot(relative);
}

/**
 * Join a relative path onto STORAGE_ROOT and prove the result is still inside
 * it. Every path this module handles was generated by `put`, so this should be
 * unreachable — which is exactly why it stays: the day someone adds a code path
 * that builds a path from a database value or a URL segment, this is what
 * refuses it. Belt and braces behind the real defence, which is that
 * app/api/files resolves files by row id and never by path.
 */
function resolveInsideRoot(relative: string): string {
  const root = path.resolve(STORAGE_ROOT);
  const resolved = path.resolve(root, relative);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new StorageError("FILE_UNREADABLE", "path escapes the storage root");
  }
  return resolved;
}

/**
 * The client's filename, made safe to store and to echo back into a
 * Content-Disposition header. Drops directory separators, control characters
 * and double quotes; it is metadata and a download name, never a path.
 *
 * A loop rather than a regex on purpose: a character class of raw control bytes
 * is unreadable in source and trivially corrupted by an edit.
 */
function safeName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "file";
  let cleaned = "";
  for (const char of base) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) continue; // control characters
    if (char === '"') continue; // would break Content-Disposition
    cleaned += char;
  }
  // Runs of dots mean nothing once the separators are gone, but "..pdf" in a
  // download name still looks like something went wrong.
  return cleaned.replace(/\.{2,}/g, ".").trim().slice(0, 200) || "file";
}
