import { importDownload } from "@/lib/import/download";

// ---------------------------------------------------------------------------
// GET /api/import/[resource]/template
//
// A Route Handler and not a Server Action, for the same reason the export is
// one: this produces a file download, which an action cannot do.
//
// The template is generated per request rather than served from a static file
// because it is generated per VIEWER — in their locale, and without the columns
// their permissions do not let them map (D59). A downloadable template with a
// quantity column that its holder is refused at commit time would be a trap.
//
// It carries the columns and nothing else. The explanation of what each one
// means is its sibling route, /instructions.
// ---------------------------------------------------------------------------

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ resource: string }> },
) {
  const { resource } = await context.params;
  return importDownload(resource, "template");
}
