import "server-only";
import { NextResponse } from "next/server";
import { enforce, ForbiddenError } from "@/lib/rbac/enforce";
import { getLocale } from "@/lib/i18n/locale";
import { XLSX_MIME } from "@/lib/storage/config";
import { refuseBeforeSetup } from "@/modules/setup/service";
import { findImportable } from "./registry";
import { fieldsFor } from "./session";
import { buildInstructions, buildTemplate, instructionsTitle } from "./template";

// ---------------------------------------------------------------------------
// The two import downloads, behind one function.
//
// `/api/import/[resource]/template` is the sheet the user fills in;
// `/api/import/[resource]/instructions` is the column reference that used to be
// its second sheet. Everything around the bytes — the permission pair, the
// per-viewer column set, the RFC 5987 file name — is identical, so it lives
// here rather than being copied into the second route.
// ---------------------------------------------------------------------------

export type ImportDownloadKind = "template" | "instructions";

export async function importDownload(
  key: string,
  kind: ImportDownloadKind,
): Promise<Response> {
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

  const refused = await refuseBeforeSetup();
  if (refused) return refused;

  const locale = await getLocale();

  // Both files describe the SAME columns: an instructions sheet documenting a
  // column the reader is not allowed to map would be a promise the wizard then
  // breaks (D59).
  const allowed = new Set((await fieldsFor(resource)).map((field) => field.key));
  const exclude = new Set(
    resource.fields.map((field) => field.key).filter((field) => !allowed.has(field)),
  );

  const build = kind === "template" ? buildTemplate : buildInstructions;
  const bytes = await build(resource, locale, { exclude });

  const title =
    kind === "template"
      ? resource.title[locale]
      : `${resource.title[locale]} — ${instructionsTitle(locale)}`;

  return new Response(bytes as unknown as BodyInit, {
    headers: headersFor(`${title}-${locale}`, `${resource.key}-${kind}`),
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
      `attachment; filename="${asciiKey}.xlsx"; filename*=UTF-8''${encoded}`,
    // Regenerated per viewer and per locale — there is no version of this worth
    // handing back from a cache.
    "Cache-Control": "no-store",
  };
}
