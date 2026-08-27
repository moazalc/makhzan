// ---------------------------------------------------------------------------
// Content-type detection from the file's own first bytes.
//
// `File.type` in a multipart upload is whatever the client said it was. Trusting
// it means a .png that is really an HTML document with a <script> in it gets
// stored, served back with Content-Type: image/png … and then someone opens it
// directly, the browser sniffs it, and it runs on our origin. So the type that
// gets stored, and the type the file is later served with, both come from here.
//
// Client-safe (pure byte inspection, no node:fs) so the upload component can
// give the same answer before sending.
// ---------------------------------------------------------------------------

export type SniffedType = {
  mime: string;
  /** Canonical extension, used to name the stored file. */
  ext: string;
};

/**
 * How much of the file `put()` hands to `sniff()`.
 *
 * The binary signatures need 12 bytes (WebP's RIFF….WEBP is the longest). The
 * two spreadsheet formats need more: XLSX is a ZIP whose FIRST ENTRY NAME is
 * the only thing distinguishing it from any other ZIP, and CSV has no signature
 * at all — it is identified by the absence of bytes text does not contain,
 * which needs a sample big enough to be evidence. 1 KB is that sample.
 */
export const SNIFF_BYTES = 1024;

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((byte, i) => bytes[i] === byte);
}

/**
 * Identify a file from its leading bytes. Returns null for anything not on the
 * allowlist — including an empty file, which some phone browsers produce when a
 * camera capture is cancelled.
 *
 * Deliberately narrow: this is an allowlist of the four formats the app stores,
 * not a general-purpose detector. Adding a format here is the ONLY way to make
 * the app accept one, which is exactly the property worth having.
 */
export function sniff(bytes: Uint8Array): SniffedType | null {
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { mime: "image/png", ext: "png" };
  }

  // JPEG: FF D8 FF. Every variant (JFIF, Exif, raw) shares this prefix.
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return { mime: "image/jpeg", ext: "jpg" };
  }

  // PDF: "%PDF-"
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return { mime: "application/pdf", ext: "pdf" };
  }

  // WebP is a RIFF container: "RIFF" <4-byte size> "WEBP". The size in between
  // is why this can't be one contiguous signature.
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    bytes.length >= 12 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mime: "image/webp", ext: "webp" };
  }

  // XLSX. A ZIP container ("PK"), which by itself is also a .zip, a
  // .docx, an .odt and a .jar. What makes it a workbook is the OPC part list:
  // `[Content_Types].xml`, which every OPC writer puts in the archive's first
  // local file header — filename at offset 30, so it lands well inside the
  // sample. Searched for rather than read at a fixed offset, because the offset
  // is a convention of the writers we have seen and the name is the standard.
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    return contains(bytes, "[Content_Types].xml")
      ? {
          mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          ext: "xlsx",
        }
      : null;
  }

  // CSV, and the only entry here identified by what it is NOT.
  //
  // A CSV has no magic number — it is text, and so is a .txt, a .json and an
  // HTML page. This check cannot tell those apart and does not try: it answers
  // "are these bytes text?", and the namespace rule is what decides that text
  // is only acceptable in the one place a spreadsheet is being uploaded. A JSON
  // file smuggled in as CSV parses into nonsense rows that the mapping screen
  // shows the user; it is never stored under a type it will be served with,
  // because nothing serves these files back.
  //
  // Kept LAST so every real signature wins first: a PDF is text-ish in its
  // header and must not be reached by this.
  if (looksTextual(bytes)) return { mime: "text/csv", ext: "csv" };

  return null;
}

/** Whether an ASCII string appears anywhere in the sample. */
function contains(bytes: Uint8Array, needle: string): boolean {
  const target = [...needle].map((character) => character.charCodeAt(0));
  outer: for (let start = 0; start + target.length <= bytes.length; start++) {
    for (let i = 0; i < target.length; i++) {
      if (bytes[start + i] !== target[i]) continue outer;
    }
    return true;
  }
  return false;
}

/**
 * Whether a sample reads as text in ANY single-byte or UTF-8 encoding.
 *
 * Encoding-agnostic on purpose: `lib/import/parse.ts` decides between UTF-8 and
 * Windows-1256 later, from the whole file, and a check here that insisted on
 * valid UTF-8 would reject exactly the Windows-1256 Arabic export that
 * motivated this feature. So the test is the one property every text encoding
 * shares and no binary format does — no NUL, and no C0 control bytes beyond the
 * four that occur in real documents.
 *
 * UTF-16 text fails this (it is half NULs) and that is correct: it would fail
 * to parse as CSV anyway, and saying so at upload beats saying so at row 1.
 */
function looksTextual(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  for (const byte of bytes) {
    if (byte === 0x00) return false;
    // Tab, newline, form feed and carriage return are the control characters a
    // text file legitimately holds.
    const allowed = byte === 0x09 || byte === 0x0a || byte === 0x0c || byte === 0x0d;
    if (byte < 0x20 && !allowed) return false;
    if (byte === 0x7f) return false;
  }
  return true;
}

/** Whether a sniffed type is something to render inline rather than download. */
export function isImageMime(mime: string): boolean {
  return mime.startsWith("image/");
}
