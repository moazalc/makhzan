// ---------------------------------------------------------------------------
// Storage configuration. Client-safe: no `server-only`, no `node:fs` — the
// upload component reads the caps and the accept list to filter the file picker
// and to reject an oversized file before it spends thirty seconds uploading it
// over a phone connection.
//
// The browser-side check is a COURTESY. lib/storage/index.ts re-checks every
// one of these against the real bytes, because everything on this side of the
// wire is caller-controlled.
// ---------------------------------------------------------------------------

// STORAGE_ROOT deliberately lives in ./index.ts, not here: this module is
// imported by the browser (for the caps and the accept list) and the filesystem
// root is server-only knowledge that has no business being in a client bundle.

/** Storage areas. The first path segment under the storage root. */
export const NAMESPACES = ["attachment", "thumb", "org", "avatar", "import"] as const;
export type Namespace = (typeof NAMESPACES)[number];

export const MB = 1024 * 1024;

type NamespaceRule = {
  maxBytes: number;
  /** Sniffed MIME types accepted here. */
  mimes: readonly string[];
};

// SVG is absent from both lists on purpose. An SVG is a document that can carry
// script, and serving one from our own origin under any Content-Disposition is
// an XSS in the app that renders it. The spec (§6.3) lists tightening the
// response headers as the alternative; refusing the format is the version that
// cannot be got wrong later.
export const IMAGE_MIMES = ["image/png", "image/jpeg", "image/webp"] as const;
export const DOCUMENT_MIMES = [...IMAGE_MIMES, "application/pdf"] as const;

/**
 * What a spreadsheet import accepts. `text/csv` is what `sniff` answers for any
 * plain-text file — see the note there — so this list is deliberately reachable
 * from ONE namespace and no other.
 */
export const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const SPREADSHEET_MIMES = [XLSX_MIME, "text/csv"] as const;

export const NAMESPACE_RULES: Record<Namespace, NamespaceRule> = {
  // Scans and photos. 10 MB is a phone photo untouched — the upload component
  // downscales images below this long before the server sees them, so a file
  // that arrives at the cap is a PDF, which is the one thing worth 10 MB.
  attachment: { maxBytes: 10 * MB, mimes: DOCUMENT_MIMES },
  // The small square copy of an image attachment. 512 KB is roughly thirty
  // times what a 256px JPEG actually weighs — deliberately loose, because this
  // cap exists to refuse a full-size photo posted in the thumbnail field, not
  // to second-guess one browser's encoder against another's.
  thumb: { maxBytes: 512 * 1024, mimes: IMAGE_MIMES },
  // The logo and the stamp. Small, because they are re-rendered on every
  // printed page and a 4 MB logo makes every invoice slow to print.
  org: { maxBytes: 2 * MB, mimes: IMAGE_MIMES },
  // The profile picture. 512 KB for the same reason `thumb` has it: the browser
  // sends a 256px square through makeThumbnail() long before the server sees the
  // file, so this cap exists to refuse a full-size photo posted at the endpoint
  // directly, not to second-guess one browser's encoder against another's.
  avatar: { maxBytes: 512 * 1024, mimes: IMAGE_MIMES },
  // A catalogue on its way in (spec §11.1). Transient: the wizard re-reads it
  // at every step and nothing keeps a row pointing at it, so these are swept by
  // AGE rather than by reachability — see prisma/storage-sweep.ts.
  //
  // 10 MB against a 2,000-row cap is loose by an order of magnitude, and that
  // is the point: the row cap is the limit the user is told about (D47), and a
  // byte cap that bit first would refuse a legitimate file for a reason that
  // has nothing to do with the rule they were given.
  import: { maxBytes: 10 * MB, mimes: SPREADSHEET_MIMES },
};

/**
 * How long an uploaded import file lives. The wizard re-reads it at every step,
 * so it must outlast a user who walks away mid-mapping; nothing reads it after
 * the commit, so it must not outlast the day.
 */
export const IMPORT_FILE_TTL_MS = 24 * 60 * 60 * 1000;

/** The `accept` attribute for a file input in this namespace. */
export function acceptFor(namespace: Namespace): string {
  return NAMESPACE_RULES[namespace].mimes.join(",");
}

/**
 * The import picker's `accept`, by EXTENSION as well as by type.
 *
 * Windows reports a .csv as `application/vnd.ms-excel` when Excel is installed
 * and as nothing at all when it is not, so a MIME-only accept list greys out
 * the very files this screen exists to take. The extensions are what the OS
 * picker actually matches on; the server still sniffs the bytes.
 */
export const IMPORT_ACCEPT = [".xlsx", ".xlsm", ".csv", ...SPREADSHEET_MIMES].join(",");

/**
 * The `accept` attribute for an explicit list of types — for a picker that
 * takes NARROWER input than its namespace allows. Products are the case: their
 * photos are managed on the product form, so the Documents tab there accepts
 * PDFs only and the two can never be confused for one another.
 *
 * Narrower only. The namespace rule is still the hard limit, re-checked against
 * the real bytes server-side; this list cannot widen it.
 */
export function acceptList(mimes: readonly string[]): string {
  return mimes.join(",");
}

export function maxBytesFor(namespace: Namespace): number {
  return NAMESPACE_RULES[namespace].maxBytes;
}

/**
 * Longest edge an uploaded image is reduced to before it leaves the browser.
 * 1600px is the point where a scanned A4 invoice is still readable and a
 * product photo still looks right on a retina screen, and it takes a 4 MB phone
 * photo to roughly 250 KB. Across ten clients with a few thousand products each
 * that is the difference between ~2 GB and ~35 GB on disk — the single biggest
 * lever on storage cost in the whole feature.
 */
export const IMAGE_MAX_EDGE = 1600;

/** JPEG/WebP quality for that downscale. */
export const IMAGE_QUALITY = 0.82;

/**
 * Edge of the square thumbnail made alongside every uploaded image.
 *
 * 256px, not 40px — the cell it fills is 40px, but the same file is used for
 * the preview strip on the product page and has to survive a retina screen at
 * 2x and 3x. At q0.7 it lands around 12-15 KB, so a 25-row product list spends
 * roughly 350 KB on pictures instead of the ~6 MB the full-size images would.
 */
export const THUMB_EDGE = 256;

/** JPEG quality for the thumbnail. Lower than IMAGE_QUALITY: at 256px in a
 *  40px cell the artefacts are invisible and the bytes are the whole point. */
export const THUMB_QUALITY = 0.7;

/** Human-readable size, for an error message the user can act on. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < MB) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / MB).toFixed(1)} MB`;
}
