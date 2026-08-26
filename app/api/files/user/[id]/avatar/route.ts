import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/rbac/session";
import { prisma } from "@/lib/prisma";
import { open } from "@/lib/storage";

// ---------------------------------------------------------------------------
// GET /api/files/user/<id>/avatar
//
// A session is required; a permission is NOT. An avatar renders inside the
// attachments card of a record a warehouse clerk with `stock:read` can see, and
// beside the actor of every audit row on a page its reader is entitled to.
// Gating this on `users:read` would blank the picture for most of the company
// while leaving the name — which the same page already shows — right beside the
// hole. The face is a recognition aid for a name the caller can already read,
// so it is protected by exactly what the name is: being signed in.
//
// The path comes from the DATABASE, resolved by user id. No user-supplied
// string ever reaches the filesystem, which is the whole traversal defence —
// `<id>` selects a row, it does not name a file.
//
// A DISABLED user's avatar still serves. `getCurrentUser` treats a disabled
// account as no session, so such a user cannot request one; their picture still
// has to render beside their name in the users list and in the audit trail.
// ---------------------------------------------------------------------------

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;

  // Signed in, but no permission check — see the header.
  const viewer = await getCurrentUser();
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const target = await prisma.user.findUnique({
    where: { id },
    select: { imagePath: true },
  });
  // An unknown id and a user with no picture are the same answer on purpose:
  // whether an id exists is not something this endpoint needs to disclose.
  if (!target?.imagePath) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const stored = await open(target.imagePath);
  if (!stored) {
    return NextResponse.json({ error: "File missing from storage" }, { status: 410 });
  }

  // The namespace only ever accepts PNG/JPEG/WebP (lib/storage/config.ts) and
  // the extension was written from the SNIFFED type in `put()`, so it is
  // trustworthy here in a way a client filename never is.
  const ext = target.imagePath.split(".").pop()?.toLowerCase();
  const mime =
    ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";

  return new Response(stored.body, {
    headers: {
      "Content-Type": mime,
      "Content-Length": String(stored.size),
      "Content-Disposition": `inline; filename="avatar.${ext}"`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      // An hour, unlike branding's minute: the caller appends a `?v=` token
      // derived from the stored file's uuid, so replacing a picture changes the
      // URL and a stale copy can never be served. This same image appears
      // twenty-five times on one page of the audit log.
      "Cache-Control": "private, max-age=3600",
    },
  });
}
