import { NextResponse } from "next/server";
import { open } from "@/lib/storage";
import { getBrandingPaths } from "@/modules/organization/service";
import { getSettings } from "@/modules/settings/service";

// ---------------------------------------------------------------------------
// GET /api/public/branding/logo
//
// The company's mark, served WITHOUT a session — the one place in the app that
// does. The sign-in page renders for someone who has not authenticated yet, and
// a self-hosted ERP that greets its users with somebody else's brand reads like
// somebody else's software.
//
// Deliberately a separate route from /api/files/org/[slot] rather than a
// relaxation of it. That one requires a session for both slots and will keep
// requiring one; weakening it to serve this page would have quietly opened the
// STAMP — which goes on documents and stands in for a signature — to the whole
// internet. Here there is no slot parameter at all, so the logo is the only
// thing this address can ever return.
//
// What this does expose, by design and with the user's agreement: anyone who
// can reach the login URL learns which company runs this instance. That is the
// trade for a branded sign-in page, and `useCompanyBranding` is the off switch
// — turning it off takes the mark off this page too, not just the shell.
// ---------------------------------------------------------------------------

export const dynamic = "force-dynamic";

export async function GET() {
  const [settings, paths] = await Promise.all([getSettings(), getBrandingPaths()]);

  // Not 403: to an unauthenticated caller "there is no logo here" and "there is
  // one but you may not see it" should be the same answer.
  if (!settings.useCompanyBranding || !paths.logo) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const stored = await open(paths.logo);
  if (!stored) {
    return NextResponse.json({ error: "File missing from storage" }, { status: 410 });
  }

  // The `org` namespace only ever accepts PNG/JPEG/WebP (lib/storage/config.ts)
  // and the extension was written from the SNIFFED type, so it is trustworthy
  // here in a way an uploaded filename never is.
  const ext = paths.logo.split(".").pop()?.toLowerCase();
  const mime =
    ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";

  return new Response(stored.body, {
    headers: {
      "Content-Type": mime,
      "Content-Length": String(stored.size),
      "Content-Disposition": `inline; filename="logo.${ext}"`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      // Short and shared-cacheable: these bytes are public, but the URL is
      // stable across replacements, so a new logo has to appear without anyone
      // clearing a cache.
      "Cache-Control": "public, max-age=60",
    },
  });
}
