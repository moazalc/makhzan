"use client";

import { IMAGE_MAX_EDGE, IMAGE_QUALITY } from "./config";

// ---------------------------------------------------------------------------
// Shrink an image in the browser, before it is uploaded.
//
// This is the single biggest lever on storage cost in the feature. A phone
// photo of an invoice is 3–5 MB; at 1600px on the long edge it is around 250 KB
// and still perfectly readable. Across ten clients with a few thousand products
// and a year of scanned paper each, that is the difference between roughly
// 2 GB and 35 GB on disk.
//
// Doing it HERE rather than on the server is a deliberate trade:
//
//  • no native dependency (sharp) to build, and no Chromium-adjacent binary to
//    keep working inside an Alpine image;
//  • the bytes on the wire shrink by 10-20x, which is the difference between a
//    usable and an unusable upload on a phone connection — the actual working
//    conditions for someone photographing a delivery note in a yard;
//  • no server CPU spent on image decoding, which is the one thing that would
//    make a 1 vCPU VPS with ten containers on it fall over.
//
// The cost is that this is a COURTESY, not a control: a crafted client can skip
// it entirely. That is fine, because lib/storage re-checks the real bytes
// against the namespace's hard cap and refuses anything over it. This makes the
// common case cheap; the server makes the hostile case safe.
// ---------------------------------------------------------------------------

/** Below this, resizing costs more than it saves. */
const SKIP_UNDER_BYTES = 300 * 1024;

/**
 * Downscale an image file, or return null to upload the original unchanged.
 *
 * Null on every failure path on purpose. A browser that cannot decode the image
 * (an old Safari, a HEIC the picker let through, a canvas that ran out of
 * memory on a 50 MP panorama) must still be able to upload — the server will
 * accept it if it fits and give a clear reason if it doesn't. Silently failing
 * to upload because a nicety broke would be much worse than a 3 MB file.
 */
export async function downscaleImage(file: File): Promise<File | null> {
  if (!file.type.startsWith("image/")) return null;
  if (file.size <= SKIP_UNDER_BYTES) return null;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }

  try {
    const { width, height } = bitmap;
    const longest = Math.max(width, height);
    if (longest <= IMAGE_MAX_EDGE) return null;

    const scale = IMAGE_MAX_EDGE / longest;
    const targetWidth = Math.round(width * scale);
    const targetHeight = Math.round(height * scale);

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, targetWidth, targetHeight);

    // PNG stays PNG. Re-encoding it as JPEG would flatten transparency onto
    // black, which is exactly what would happen to a logo — and a PNG here is
    // usually a screenshot or a flatbed scan, which is the case PNG compresses
    // well anyway. Everything else becomes JPEG, which is what a camera
    // produced in the first place.
    const type = file.type === "image/png" ? "image/png" : "image/jpeg";
    const blob = await toBlob(canvas, type);
    if (!blob) return null;

    // If the round trip didn't actually help, keep the original: re-encoding an
    // already-optimized image can make it bigger.
    if (blob.size >= file.size) return null;

    return new File([blob], renameFor(file.name, type), {
      type,
      lastModified: Date.now(),
    });
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, IMAGE_QUALITY);
  });
}

/**
 * Keep the user's filename but make the extension honest — the name is shown
 * back to them as "what I uploaded", and a JPEG called `scan.png` invites a
 * bug report. The stored path is unrelated to this (lib/storage names files
 * itself); this is display metadata only.
 */
function renameFor(name: string, type: string): string {
  const ext = type === "image/png" ? "png" : "jpg";
  const base = name.replace(/\.[^.]+$/, "");
  return `${base || "image"}.${ext}`;
}
