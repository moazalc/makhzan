import { NextResponse } from "next/server";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { refuseBeforeSetup } from "@/modules/setup/service";
import { findImportable } from "@/lib/import/registry";
import { buildProblemFile, errorText, failedRows } from "@/lib/import/errors";
import { planImport } from "@/lib/import/plan";
import {
  decodeMapping,
  fieldsFor,
  ImportFileError,
  openImport,
} from "@/lib/import/session";
import { XLSX_MIME } from "@/lib/storage/config";

// ---------------------------------------------------------------------------
// GET /api/import/[resource]/errors?file=&name=&sheet=&header=&map=
//
// The problem-rows download (D44), and it takes exactly the same parameters the
// review screen was rendered from — because it re-derives the plan from them
// rather than being handed one. That is D48 doing its second job: the file the
// user downloads cannot disagree with the screen they downloaded it from, since
// neither of them is reading a stored copy of the other's answer.
//
// Offered twice on purpose (§11.5): once beside the import button, and again
// on the done screen — which is when people actually click it.
// ---------------------------------------------------------------------------

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ resource: string }> },
) {
  const { resource: key } = await context.params;
  const resource = findImportable(key);
  if (!resource) {
    return NextResponse.json({ error: "Unknown import resource" }, { status: 404 });
  }

  const url = new URL(request.url);
  const token = url.searchParams.get("file") ?? "";
  const fileName = url.searchParams.get("name") ?? "import.xlsx";

  const refused = await refuseBeforeSetup();
  if (refused) return refused;

  try {
    // openImport enforces `data:import` and the resource's own create key.
    const session = await openImport({
      resource,
      token,
      fileName,
      sheet: numberParam(url, "sheet"),
      // `header` is one-based in the URL — it is the row number a person sees
      // on screen 2 — and an index here.
      headerRow: rowIndexParam(url, "header"),
    });

    const fields = await fieldsFor(resource);
    const allowed = new Set(fields.map((field) => field.key));
    const mapping = decodeMapping(
      url.searchParams.get("map") ?? undefined,
      session.headers.length,
      allowed,
    );

    const plan = await planImport({
      resource,
      headers: session.headers,
      rows: session.rows,
      mapping,
    });

    if (failedRows(plan).length === 0) {
      return NextResponse.json({ error: "Nothing failed" }, { status: 404 });
    }

    const locale = await getLocale();
    const dict = await getDictionary(locale);
    const text = errorText(
      resource.fields,
      locale,
      dict.productsImport.errors,
      dict.productsImport.errors.UNKNOWN,
    );

    const bytes = await buildProblemFile({
      plan,
      headers: session.headers,
      locale,
      text,
      sheetName: session.sheets[session.sheetIndex]?.name ?? "Errors",
    });

    return new Response(bytes as unknown as BodyInit, {
      headers: headersFor(dict.productsImport.problemFileName, resource.key),
    });
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof ImportFileError) {
      return NextResponse.json({ error: error.code }, { status: 400 });
    }
    throw error;
  }
}

function rowIndexParam(url: URL, name: string): number | undefined {
  const value = numberParam(url, name);
  return value !== undefined && value > 0 ? value - 1 : undefined;
}

function numberParam(url: URL, name: string): number | undefined {
  const raw = url.searchParams.get(name);
  if (raw === null) return undefined;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : undefined;
}

function headersFor(filename: string, asciiKey: string): HeadersInit {
  const encoded = encodeURIComponent(`${filename}.xlsx`);
  return {
    "Content-Type": XLSX_MIME,
    "Content-Disposition":
      `attachment; filename="${asciiKey}-errors.xlsx"; filename*=UTF-8''${encoded}`,
    "Cache-Control": "no-store",
  };
}
