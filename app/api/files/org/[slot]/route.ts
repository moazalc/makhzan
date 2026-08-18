import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/rbac/session";
import { open } from "@/lib/storage";
import { getBrandingPaths } from "@/modules/organization/service";
import { BRANDING_SLOTS, type BrandingSlot } from "@/modules/organization/schema";

// ---------------------------------------------------------------------------
// GET /api/files/org/logo | /api/files/org/stamp
//
// Separate from /api/files/[id] because branding is not an attachment: there
// are exactly two of them, they live in columns on Organization, and — the
// operative difference — they are read by the PRINT layer, where the person
// looking at the page may be a warehouse clerk with `invoices:read` and nothing
// else. Routing them through the attachment endpoint would mean gating them on
// a permission most of the people who print documents do not have, and the
// company's own invoices would come out unbranded.
//
// So: a session is required, a specific permission is not. Same reasoning as
// `getSettings()` and `getBrandingPaths()` (spec §4.2 finding 5). The static
// `org` segment wins over the sibling `[id]` route, so no attachment id can
// ever be resolved through here.
// ---------------------------------------------------------------------------

export const dynamic = "force-dynamic";

function isSlot(value: string): value is BrandingSlot {
  return (BRANDING_SLOTS as readonly string[]).includes(value);
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ slot: string }> },
) {
  const { slot } = await context.params;
  if (!isSlot(slot)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Signed in, but no permission check — see the header.
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const paths = await getBrandingPaths();
  const path = paths[slot];
  if (!path) return NextResponse.json({ error: "Not set" }, { status: 404 });

  const stored = await open(path);
  if (!stored) {
    return NextResponse.json({ error: "File missing from storage" }, { status: 410 });
  }

  // The namespace only ever accepts PNG/JPEG/WebP (lib/storage/config.ts), and
  // the extension was written from the sniffed type, so it is trustworthy here
  // in a way a user-supplied filename never is.
  const ext = path.split(".").pop()?.toLowerCase();
  const mime =
    ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";

  return new Response(stored.body, {
    headers: {
      "Content-Type": mime,
      "Content-Length": String(stored.size),
      "Content-Disposition": `inline; filename="${slot}.${ext}"`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      // Short, because unlike an attachment this URL is stable across replacements:
      // a new logo has to show up without anyone clearing their cache.
      "Cache-Control": "private, max-age=60",
    },
  });
}
