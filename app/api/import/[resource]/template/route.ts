import { NextResponse } from "next/server";
import { enforce, ForbiddenError } from "@/lib/rbac/enforce";
import { getLocale } from "@/lib/i18n/locale";
import { findImportable } from "@/lib/import/registry";
import { fieldsFor } from "@/lib/import/session";
import { buildTemplate } from "@/lib/import/template";
import { XLSX_MIME } from "@/lib/storage/config";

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
// ---------------------------------------------------------------------------

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ resource: string }> },
) {
  const { resource: key } = await context.params;
  const resource = findImportable(key);
  if (!resource) {
    return NextResponse.json({ error: "Unknown import resource" }, { status: 404 });
  }

  try {
    await enforce("data:import");
    await enforce(resource.permission);
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    throw error;
  }

  const locale = await getLocale();
  const allowed = new Set((await fieldsFor(resource)).map((field) => field.key));
  const exclude = new Set(
    resource.fields.map((field) => field.key).filter((field) => !allowed.has(field)),
  );

  const bytes = await buildTemplate(resource, locale, { exclude });

  return new Response(bytes as unknown as BodyInit, {
    headers: headersFor(`${resource.title[locale]}-${locale}`, resource.key),
  });
}

/**
 * `filename` carries an ASCII fallback for the clients that ignore RFC 5987;
 * `filename*` carries the real, possibly Arabic name. Sending only the former
 * names every Arabic template "products.xlsx"; only the latter breaks those
 * clients outright. Same handling as lib/export's downloads.
 */
function headersFor(filename: string, asciiKey: string): HeadersInit {
  const encoded = encodeURIComponent(`${filename}.xlsx`);
  return {
    "Content-Type": XLSX_MIME,
    "Content-Disposition":
      `attachment; filename="${asciiKey}-template.xlsx"; filename*=UTF-8''${encoded}`,
    // Regenerated per viewer and per locale — there is no version of this worth
    // handing back from a cache.
    "Cache-Control": "no-store",
  };
}
