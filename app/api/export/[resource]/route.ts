import { NextResponse } from "next/server";
import type { Column } from "@/components/data-table/types";
import { prisma } from "@/lib/prisma";
import { writeAudit } from "@/lib/audit";
import { enforce, ForbiddenError } from "@/lib/rbac/enforce";
import { getCurrentUser } from "@/lib/rbac/session";
import { getClientInfo, getLogger, getRequestId } from "@/lib/request-context";
import { getLocale } from "@/lib/i18n/locale";
import { parseListParams, type ListParams } from "@/lib/list-params";
import { refuseBeforeSetup } from "@/modules/setup/service";
import { findExportable } from "@/lib/export/registry";
import { HIDE_PARAM, parseHidden } from "@/components/data-table/hidden-columns";
import { csvHeaderLine, csvRowLine } from "@/lib/export/csv";
import { toXlsxStream } from "@/lib/export/xlsx";
import { textStream } from "@/lib/export/stream";
import {
  DEFAULT_MAX_ROWS,
  EXPORT_CHUNK_SIZE,
  ExportInputError,
  isExportFormat,
  type AnyExportResource,
  type ExportContext,
  type ExportFormat,
  type RawParams,
} from "@/lib/export/types";

// ---------------------------------------------------------------------------
// GET /api/export/[resource]?format=csv|xlsx&<the page's own searchParams>
//
// A Route Handler rather than a Server Action, per architecture §6: this
// produces a file download, which an action cannot do.
//
// The whole endpoint is one idea: parse the URL exactly as the page does, call
// the page's own list query with a bigger page size, and serialize the rows.
// Nothing here knows what a product or an invoice is.
//
// Permissions are checked TWICE on purpose (spec §5.3): `data:export`, because
// bulk extraction of an entire customer list is a materially different act from
// paging through it, and then the resource's own `:read` key — which the
// service enforces again on every chunk regardless.
// ---------------------------------------------------------------------------

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ resource: string }> },
) {
  const { resource: key } = await context.params;
  const resource = findExportable(key);
  if (!resource) {
    return NextResponse.json({ error: "Unknown export resource" }, { status: 404 });
  }

  const url = new URL(request.url);
  const format = url.searchParams.get("format") ?? "csv";
  if (!isExportFormat(format)) {
    return NextResponse.json(
      { error: "Unsupported format. Use csv or xlsx." },
      { status: 400 },
    );
  }

  try {
    await enforce("data:export");
    await enforce(resource.permission);
  } catch (error) {
    if (error instanceof ForbiddenError) {
      // Mirrors lib/command.ts: a denial is the intrusion signal, and bulk
      // egress is exactly where it matters.
      await recordExport(resource, format, {
        result: "FORBIDDEN",
        error: error.message,
        rowCount: 0,
        filters: filtersOf(url),
      });
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    throw error;
  }

  const refused = await refuseBeforeSetup();
  if (refused) return refused;

  const raw = rawParams(url);
  const locale = await getLocale();
  // Gregorian, deliberately, whatever the person exporting reads on screen:
  // a spreadsheet's date column has to stay a DATE (lib/export/types.ts).
  const ctx: ExportContext = { locale, calendar: "gregorian" };
  const maxRows = resource.maxRows ?? DEFAULT_MAX_ROWS;

  const listParams: ListParams = {
    ...parseListParams(raw, {
      sortable: resource.sortable,
      defaultSort: resource.defaultSort,
    }),
    page: 1,
    pageSize: EXPORT_CHUNK_SIZE,
  };
  // Narrowed once here so the row generator below can close over it.
  const found = resource;

  let head: { columns: Column<never>[]; first: { rows: never[]; total: number } };
  try {
    head = {
      columns: await resource.columns(raw),
      first: await resource.load({ raw, params: listParams }),
    };
  } catch (error) {
    if (error instanceof ExportInputError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
  const { first } = head;
  // The columns hidden on screen are not in the file either: it is what the
  // person was looking at (components/data-table/hidden-columns.ts).
  const hidden = parseHidden(url.searchParams.get(HIDE_PARAM));
  const columns = head.columns.filter((column) => !hidden.has(column.id));

  // Cap rather than truncate. A silently short file is the worst outcome here:
  // it looks complete, gets reconciled against, and is wrong. Say so instead,
  // and name the fix (narrow the filters).
  if (first.total > maxRows) {
    return NextResponse.json(
      {
        error: `This export would contain ${first.total} rows, above the limit of ${maxRows}. Narrow the filters or date range and try again.`,
        total: first.total,
        maxRows,
      },
      { status: 413 },
    );
  }

  await recordExport(resource, format, {
    result: "OK",
    rowCount: first.total,
    filters: filtersOf(url),
  });

  const log = await getLogger();
  const onError = (error: unknown) =>
    log.error("export stream failed", { resource: resource.key, format, error });

  // Rows are read page by page as the response drains, so a 50k-row export
  // never holds more than one chunk in memory. A concurrent insert can shift
  // the offsets mid-read; the alternative — one long-lived REPEATABLE READ
  // transaction across the whole download — is a worse trade for a report.
  async function* rows(): AsyncGenerator<never> {
    yield* first.rows;
    const pages = Math.ceil(first.total / EXPORT_CHUNK_SIZE);
    for (let page = 2; page <= pages; page++) {
      const next = await found.load({ raw, params: { ...listParams, page } });
      yield* next.rows;
    }
  }

  const filename = `${resource.title[locale]}-${today()}`;

  if (format === "xlsx") {
    return new Response(
      toXlsxStream({
        columns,
        rows: rows(),
        ctx,
        sheetName: resource.title[locale],
        onError,
      }),
      { headers: headersFor(filename, resource.key, "xlsx") },
    );
  }

  async function* csv() {
    yield csvHeaderLine(columns, ctx);
    for await (const row of rows()) yield csvRowLine(columns, row, ctx);
  }

  return new Response(textStream(csv(), onError), {
    headers: headersFor(filename, resource.key, "csv"),
  });
}

const CONTENT_TYPE: Record<ExportFormat, string> = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/**
 * `filename` carries an ASCII fallback (the resource key) for the handful of
 * clients that ignore RFC 5987; `filename*` carries the real, possibly Arabic
 * name. Sending only the former would name every Arabic export "export.csv";
 * sending only the latter breaks those clients outright.
 */
function headersFor(
  filename: string,
  asciiKey: string,
  format: ExportFormat,
): HeadersInit {
  const ascii = `${asciiKey}-${today()}.${format}`;
  const encoded = encodeURIComponent(`${filename}.${format}`);
  return {
    "Content-Type": CONTENT_TYPE[format],
    "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`,
    // A report is a point-in-time answer; nothing should hand back yesterday's.
    "Cache-Control": "no-store",
  };
}

function today(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function rawParams(url: URL): RawParams {
  const out: RawParams = {};
  for (const [name, value] of url.searchParams) out[name] = value;
  return out;
}

/** What the audit row records about the request — the URL minus `format`. */
function filtersOf(url: URL): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of url.searchParams) {
    if (name !== "format") out[name] = value;
  }
  return out;
}

/**
 * Bulk data egress is an audit event (spec §5.4). Written outside any
 * transaction and never allowed to fail the download: losing the row is bad,
 * turning a working export into a 500 because the audit table hiccuped is
 * worse — and the same reasoning `lib/command.ts`'s `safeAudit` uses.
 */
async function recordExport(
  resource: AnyExportResource,
  format: ExportFormat,
  meta: {
    result: "OK" | "FORBIDDEN";
    rowCount: number;
    filters: Record<string, string>;
    error?: string;
  },
): Promise<void> {
  try {
    const [user, client, requestId] = await Promise.all([
      getCurrentUser(),
      getClientInfo(),
      getRequestId(),
    ]);
    await writeAudit(prisma, {
      action: "export.run",
      result: meta.result,
      error: meta.error ?? null,
      entityType: "Export",
      entityRef: resource.key,
      userId: user?.id ?? null,
      userEmail: user?.email ?? null,
      userName: user?.name ?? null,
      ip: client.ip,
      userAgent: client.userAgent,
      requestId,
      meta: {
        resource: resource.key,
        format,
        rowCount: meta.rowCount,
        filters: meta.filters,
      },
    });
  } catch (error) {
    const log = await getLogger();
    log.error("export audit write failed", { resource: resource.key, error });
  }
}
