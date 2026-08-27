import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  absolute,
  open,
  put,
  remove,
  StorageError,
  STORAGE_ROOT,
} from "@/lib/storage";
import { sniff } from "@/lib/storage/sniff";
import { MB } from "@/lib/storage/config";

// ---------------------------------------------------------------------------
// The storage layer's job is to be suspicious of its input. Everything it is
// handed — the size, the declared type, the filename — arrives from a browser
// and is a claim rather than a fact, so these tests are mostly about what it
// REFUSES.
//
// The one that matters most is the type sniff: the MIME it stores is the MIME
// the file is later served with, and if that can be chosen by whoever uploaded
// the file then "product photo" can be made to mean "script on our origin".
// ---------------------------------------------------------------------------

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_MAGIC = [0xff, 0xd8, 0xff, 0xe0];
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34];
const WEBP_MAGIC = [
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
];

/** A file whose first bytes are a real signature and whose body is padding. */
function fileOf(
  magic: number[],
  name: string,
  { type = "application/octet-stream", pad = 64 } = {},
): File {
  const bytes = new Uint8Array(magic.length + pad);
  bytes.set(magic, 0);
  return new File([bytes], name, { type });
}

describe("sniff", () => {
  it("identifies the four accepted formats from their magic bytes", () => {
    expect(sniff(new Uint8Array(PNG_MAGIC))).toEqual({ mime: "image/png", ext: "png" });
    expect(sniff(new Uint8Array(JPEG_MAGIC))).toEqual({ mime: "image/jpeg", ext: "jpg" });
    expect(sniff(new Uint8Array(PDF_MAGIC))).toEqual({ mime: "application/pdf", ext: "pdf" });
    expect(sniff(new Uint8Array(WEBP_MAGIC))).toEqual({ mime: "image/webp", ext: "webp" });
  });

  it("refuses anything else, including an empty buffer", () => {
    expect(sniff(new Uint8Array([]))).toBeNull();
    // A RIFF container that is not WebP (a .wav) shares the first four bytes.
    expect(sniff(new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45]))).toBeNull();
    // A ZIP that is not an OPC package — a .zip, a .jar — is not a workbook.
    expect(sniff(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]))).toBeNull();
  });

  it("identifies a workbook by its OPC part list, not by being a ZIP", () => {
    const xlsx = new Uint8Array([
      0x50, 0x4b, 0x03, 0x04,
      ...new TextEncoder().encode("....[Content_Types].xml"),
    ]);
    expect(sniff(xlsx)).toEqual({
      mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ext: "xlsx",
    });
  });

  it("answers text/csv for anything textual, and lets the namespace decide", () => {
    // CSV has no signature, so this is the one entry identified by what the
    // bytes are NOT. It cannot tell a CSV from an SVG or an HTML page and does
    // not try: NAMESPACE_RULES is what confines `text/csv` to the one place a
    // spreadsheet is being uploaded, which is why an SVG still cannot be
    // stored as a logo (see the `put` test below).
    expect(sniff(new TextEncoder().encode("ref,label\n1,Bolt\n"))).toEqual({
      mime: "text/csv",
      ext: "csv",
    });
    expect(sniff(new TextEncoder().encode("<svg xmlns="))?.mime).toBe("text/csv");
    expect(sniff(new TextEncoder().encode("<!DOCTYPE html>"))?.mime).toBe("text/csv");
  });
});

describe("put", () => {
  it("stores the file and returns its sniffed type, not the declared one", async () => {
    // The client claims text/plain; the bytes say PNG. The bytes win, because
    // this is the value that becomes the Content-Type on the way back out.
    const stored = await put("attachment", fileOf(PNG_MAGIC, "photo.png", { type: "text/plain" }));

    expect(stored.mime).toBe("image/png");
    expect(stored.path).toMatch(/^attachment\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.png$/);
    expect(existsSync(absolute(stored.path))).toBe(true);

    await remove(stored.path);
  });

  it("never builds the stored path from the client's filename", async () => {
    const stored = await put(
      "attachment",
      fileOf(PDF_MAGIC, "../../../../etc/passwd", { type: "application/pdf" }),
    );

    // The name is kept as metadata with its separators stripped; the path on
    // disk is ours and stays inside the root.
    expect(stored.originalName).toBe("passwd");
    expect(stored.path).not.toContain("..");
    expect(absolute(stored.path).startsWith(absolute(""))).toBe(true);

    await remove(stored.path);
  });

  it("refuses a type that is not on the namespace's allowlist", async () => {
    // PDF is fine as an attachment and wrong as a logo — same bytes, different
    // namespace, different answer.
    await expect(put("org", fileOf(PDF_MAGIC, "logo.pdf"))).rejects.toMatchObject({
      code: "FILE_TYPE_NOT_ALLOWED",
    });
  });

  it("refuses an unrecognized format outright", async () => {
    const svg = new File([new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')], "logo.svg", {
      type: "image/svg+xml",
    });
    // SVG is a document that can carry script, and no namespace accepts one.
    //
    // It is refused one step later than it used to be. Since the import
    // namespace arrived, `sniff` answers `text/csv` for ANY textual file — CSV
    // has no signature to recognise — so an SVG now fails the namespace's MIME
    // list rather than the sniff. Same refusal, and a better message: "only
    // PNG, JPEG, WebP and PDF are accepted" tells the user what to do, where
    // "that file couldn't be read" does not.
    await expect(put("org", svg)).rejects.toBeInstanceOf(StorageError);
    await expect(put("org", svg)).rejects.toMatchObject({
      code: "FILE_TYPE_NOT_ALLOWED",
    });
  });

  it("takes a CSV into the import namespace and nowhere else", async () => {
    const csv = () =>
      new File([new TextEncoder().encode("ref,label\nB-1,Bolt\n")], "catalogue.csv", {
        type: "text/csv",
      });

    await expect(put("attachment", csv())).rejects.toMatchObject({
      code: "FILE_TYPE_NOT_ALLOWED",
    });

    const stored = await put("import", csv());
    expect(stored.mime).toBe("text/csv");
    expect(stored.path).toMatch(/^import\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.csv$/);

    await remove(stored.path);
  });

  it("refuses an empty file", async () => {
    await expect(
      put("attachment", new File([], "nothing.png", { type: "image/png" })),
    ).rejects.toMatchObject({ code: "FILE_REQUIRED" });
  });

  it("refuses a file over the namespace cap", async () => {
    // The org namespace caps at 2 MB; 3 MB of valid PNG is still refused.
    const big = fileOf(PNG_MAGIC, "huge.png", { pad: 3 * MB });
    await expect(put("org", big)).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  });

  it("accepts an image in the avatar namespace and refuses a document", async () => {
    // The avatar namespace takes exactly what `org` takes — PNG/JPEG/WebP —
    // for the same reason: an SVG served from our origin is an XSS in whatever
    // renders it, and a PDF is not a face.
    const png = await put("avatar", fileOf(PNG_MAGIC, "me.png"));
    expect(png.mime).toBe("image/png");
    expect(png.path).toMatch(/^avatar\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.png$/);
    await remove(png.path);

    const jpeg = await put("avatar", fileOf(JPEG_MAGIC, "me.jpg"));
    expect(jpeg.mime).toBe("image/jpeg");
    await remove(jpeg.path);

    const webp = await put("avatar", fileOf(WEBP_MAGIC, "me.webp"));
    expect(webp.mime).toBe("image/webp");
    await remove(webp.path);

    await expect(put("avatar", fileOf(PDF_MAGIC, "me.pdf"))).rejects.toMatchObject({
      code: "FILE_TYPE_NOT_ALLOWED",
    });
  });

  it("refuses an avatar over 512 KB", async () => {
    // The browser crops to a 256px square (~12-15 KB) long before this, so the
    // cap exists to refuse a full-size photo posted at the endpoint directly.
    const big = fileOf(PNG_MAGIC, "huge.png", { pad: 600 * 1024 });
    await expect(put("avatar", big)).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  });

  it("writes distinct paths for identical content", async () => {
    // Two photos of the same pallet must not collide, and `wx` means a
    // collision would be a hard failure rather than a silent overwrite.
    const a = await put("attachment", fileOf(PNG_MAGIC, "a.png"));
    const b = await put("attachment", fileOf(PNG_MAGIC, "a.png"));

    expect(a.path).not.toBe(b.path);
    expect(a.digest).toBe(b.digest); // same bytes, so the digest still matches

    await remove(a.path);
    await remove(b.path);
  });
});

describe("open / remove", () => {
  it("round-trips the exact bytes that were stored", async () => {
    const body = new Uint8Array([...PDF_MAGIC, 1, 2, 3, 4, 5]);
    const stored = await put("attachment", new File([body], "doc.pdf"));

    const opened = await open(stored.path);
    expect(opened).not.toBeNull();
    expect(opened!.size).toBe(body.byteLength);
    expect(new Uint8Array(await readFile(absolute(stored.path)))).toEqual(body);

    await remove(stored.path);
  });

  it("returns null rather than throwing when the bytes are gone", async () => {
    // The database-restored-without-its-volume case. The caller renders a
    // missing file; it must not be a 500.
    expect(await open("attachment/2026/01/does-not-exist.pdf")).toBeNull();
  });

  it("treats removing a missing file as success", async () => {
    // The row is being deleted in the same breath — refusing here would leave a
    // row pointing at nothing forever.
    await expect(remove("attachment/2026/01/gone.pdf")).resolves.toBeUndefined();
  });

  it("refuses to resolve a path outside the storage root", async () => {
    // Unreachable through the app (paths are generated, and files are served by
    // row id) — this is the backstop that keeps it that way.
    await expect(open("../../../etc/passwd")).rejects.toMatchObject({
      code: "FILE_UNREADABLE",
    });
    expect(() => absolute("/etc/passwd")).toThrow(StorageError);
  });

  it("keeps the test suite out of the working copy's storage directory", () => {
    // Guards the guard in tests/env.ts: if STORAGE_ROOT ever stops being
    // overridden, this suite would start deleting real uploads.
    expect(STORAGE_ROOT).toContain(".tmp-storage");
  });
});
