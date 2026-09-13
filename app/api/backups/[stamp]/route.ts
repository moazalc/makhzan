import { NextResponse } from "next/server";
import { openBackupPart, SuperAdminOnlyError } from "@/modules/backups/service";

// ---------------------------------------------------------------------------
// GET /api/backups/<stamp>?part=db|files
//
// A Route Handler rather than a Server Action, per architecture §6: this
// streams bytes, which an action cannot do.
//
// The URL names a BACKUP, not a location — the same idea as app/api/files. The
// stamp is checked against a fixed shape and looked up in the known tiers, so
// there is no path here to traverse.
// ---------------------------------------------------------------------------

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ stamp: string }> },
) {
  const { stamp } = await context.params;
  const part = new URL(request.url).searchParams.get("part");
  if (part !== "db" && part !== "files") {
    return NextResponse.json({ error: "part must be db or files" }, { status: 400 });
  }

  let file: Awaited<ReturnType<typeof openBackupPart>>;
  try {
    file = await openBackupPart(stamp, part);
  } catch (error) {
    if (error instanceof SuperAdminOnlyError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    throw error;
  }

  if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 });

  return new Response(file.body, {
    headers: {
      "Content-Type": part === "db" ? "application/octet-stream" : "application/gzip",
      "Content-Length": String(file.size),
      // The name is one of two fixed shapes built from a validated stamp, so it
      // is plain ASCII and needs no RFC 5987 encoding.
      "Content-Disposition": `attachment; filename="${file.fileName}"`,
      "X-Content-Type-Options": "nosniff",
      // A whole database: never cached by anything, anywhere.
      "Cache-Control": "no-store",
    },
  });
}
