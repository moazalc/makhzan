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

// Longest signature we look at (WebP needs 12 bytes: RIFF….WEBP).
export const SNIFF_BYTES = 16;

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

  return null;
}

/** Whether a sniffed type is something to render inline rather than download. */
export function isImageMime(mime: string): boolean {
  return mime.startsWith("image/");
}
