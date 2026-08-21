"use client";

import {
  IMAGE_MAX_EDGE,
  IMAGE_QUALITY,
  THUMB_EDGE,
  THUMB_QUALITY,
} from "./config";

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
    const blob = await toBlob(canvas, type, IMAGE_QUALITY);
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

/**
 * A small SQUARE copy of an image, for list rows and preview strips.
 *
 * Square by center crop rather than by letterboxing, because every place this
 * is shown is a square well: a letterboxed thumbnail would put grey bars inside
 * a 40px cell and leave perhaps 25px of actual photo. A part on a workbench is
 * in the middle of the frame; cropping to the middle is the version that shows
 * the part.
 *
 * Always JPEG, transparency included — a thumbnail is a picture of something,
 * never a logo over a page background, and the alpha channel is pure cost here.
 * Transparent areas would composite to black on a canvas, so they are painted
 * white first: a PNG cut-out of a part on a transparent background is
 * overwhelmingly a photo someone had masked, and white is the background it was
 * masked against.
 *
 * Null on every failure path, exactly like `downscaleImage` and for the same
 * reason: a browser that cannot do this must still be able to upload. The
 * caller stores no `thumbPath`, and every reader falls back to the full image.
 */
export async function makeThumbnail(file: File): Promise<File | null> {
  if (!file.type.startsWith("image/")) return null;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }

  try {
    const { width, height } = bitmap;
    if (width === 0 || height === 0) return null;

    // The largest centred square that fits inside the source.
    const edge = Math.min(width, height);
    const sourceX = Math.round((width - edge) / 2);
    const sourceY = Math.round((height - edge) / 2);

    // Never upscale: an image smaller than the thumbnail box is copied at its
    // own size rather than blown up into a blurry 256px square.
    const target = Math.min(THUMB_EDGE, edge);

    const canvas = document.createElement("canvas");
    canvas.width = target;
    canvas.height = target;
    const context = canvas.getContext("2d");
    if (!context) return null;

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, target, target);
    context.drawImage(
      bitmap,
      sourceX,
      sourceY,
      edge,
      edge,
      0,
      0,
      target,
      target,
    );

    const blob = await toBlob(canvas, "image/jpeg", THUMB_QUALITY);
    if (!blob) return null;

    return new File([blob], renameFor(file.name, "image/jpeg"), {
      type: "image/jpeg",
      lastModified: Date.now(),
    });
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}

function toBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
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
