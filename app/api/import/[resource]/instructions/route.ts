import { importDownload } from "@/lib/import/download";

// ---------------------------------------------------------------------------
// GET /api/import/[resource]/instructions
//
// The column reference: one row per column, what it means, what it accepts.
// It was the template's second sheet until it became clear that the template is
// a file the user EDITS and hands back — anything in it that is not their data
// is something they have to work around.
// ---------------------------------------------------------------------------

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ resource: string }> },
) {
  const { resource } = await context.params;
  return importDownload(resource, "instructions");
}
