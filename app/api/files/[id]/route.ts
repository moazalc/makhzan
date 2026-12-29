import { NextResponse } from "next/server";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { getLogger } from "@/lib/request-context";
import { open } from "@/lib/storage";
import { isImageMime } from "@/lib/storage/sniff";
import { getAttachmentForDownload } from "@/modules/attachments/service";
import { refuseBeforeSetup } from "@/modules/setup/service";

// ---------------------------------------------------------------------------
// GET /api/files/<attachmentId>
//
// A Route Handler rather than a Server Action, per architecture §6: this
// streams bytes, which an action cannot do.
//
// THE URL NAMES A ROW, NOT A LOCATION. That is the whole design. A path-shaped
// URL (`/api/files/attachment/2026/08/xyz.pdf`) is a URL people edit, and every
// defence after that is a `..` check you have to keep getting right. Here the
// id is looked up in THIS database and the parent's read permission is enforced
// on what comes back, so there is no path to traverse, no filename to guess,
// and — under the one-container-per-client deployment in DEPLOY.md — no id from
// another client's database that could resolve to anything at all.
//
// A missing row and a denied row are deliberately different: 404 vs 403. The
// ids are unguessable cuids, so 403 leaks nothing an attacker did not already
// have, and "you can't see this" is a far more useful answer to a colleague who
// followed a link than "it doesn't exist".
// ---------------------------------------------------------------------------

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  // `?v=thumb` asks for the small square copy. NOT a second permission surface:
  // the row is resolved and the parent's read permission enforced exactly as
  // for the full file, and only then does this decide which of that row's two
  // paths to open. A caller who may not see the photo may not see its thumbnail
  // either, and neither can be reached without an id from this database.
  const wantsThumb =
    new URL(request.url).searchParams.get("v") === "thumb";

  let file: Awaited<ReturnType<typeof getAttachmentForDownload>>;
  try {
    file = await getAttachmentForDownload(id);
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    throw error;
  }

  const refused = await refuseBeforeSetup();
  if (refused) return refused;
  if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // Falling back to the full image is what makes `?v=thumb` safe to use
  // everywhere without asking first: a photo uploaded before thumbnails
  // existed, or by a browser that could not make one, still renders. The cell
  // is 40px either way — the only difference is how many bytes crossed the
  // wire to fill it.
  const useThumb = wantsThumb && file.thumbPath !== null;
  const servedPath = useThumb ? file.thumbPath! : file.path;

  const stored = await open(servedPath);
  if (!stored) {
    // The row exists but the bytes do not — a database restored without its
    // storage volume, which is a real operational mistake and worth naming in
    // the log rather than returning a bare 404 nobody can act on.
    const log = await getLogger();
    log.error("attachment bytes missing", {
      attachmentId: file.id,
      path: servedPath,
      variant: useThumb ? "thumb" : "full",
      entityType: file.entityType,
    });
    return NextResponse.json({ error: "File missing from storage" }, { status: 410 });
  }

  return new Response(stored.body, {
    headers: {
      // The SNIFFED type, from lib/storage — never the browser's claim at
      // upload time. This is the header that decides whether a file the user
      // called "photo.png" is treated as a script.
      // A thumbnail is always the JPEG this app encoded, whatever the original
      // was — serving a 256px JPEG under the source PNG's type would be the
      // same lie about bytes that the sniffing exists to prevent.
      "Content-Type": useThumb ? "image/jpeg" : file.mime,
      "Content-Length": String(stored.size),
      "Content-Disposition": useThumb
        ? "inline"
        : contentDisposition(file.mime, file.originalName),
      // Without this a browser is free to disagree with Content-Type and
      // sniff the body itself, which is the whole attack this pair prevents.
      "X-Content-Type-Options": "nosniff",
      // Belt and braces for anything opened directly in a tab: even if a file
      // somehow renders as a document, it can load and reach nothing.
      "Content-Security-Policy": "default-src 'none'; sandbox",
      // `private`: these are one company's papers and must never be held by a
      // shared proxy. An hour is safe because the bytes at an id never change —
      // an edit uploads a new file with a new id.
      "Cache-Control": "private, max-age=3600",
    },
  });
}

/**
 * Images render in the page; everything else downloads.
 *
 * A PDF served inline runs in the browser's PDF viewer on our own origin, and
 * the viewer is a much larger attack surface than an <img> decoder for a file
 * a customer emailed us. Downloading it hands the decision to the desktop,
 * where it belongs.
 */
function contentDisposition(mime: string, name: string): string {
  const kind = isImageMime(mime) ? "inline" : "attachment";
  // ASCII fallback plus RFC 5987 for the real, probably-Arabic name — the same
  // pairing app/api/export/[resource] uses, and for the same reason.
  const ascii = name.replace(/[^\x20-\x7e]/g, "_") || "file";
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
