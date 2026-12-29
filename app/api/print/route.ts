import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/rbac/session";
import {
  RENDER_PARAM,
  defaultOptions,
  docTypeForPath,
  optionsFromQuery,
} from "@/lib/print/config";
import { PrintBusyError, renderPdf } from "@/lib/print/pdf";
import { logger } from "@/lib/logger";
import { refuseBeforeSetup } from "@/modules/setup/service";

// Chromium and a long render: never the edge, never cached.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/print?u=<print route path + query>
 *
 * Turns one print route into a PDF. `u` must be one of the print routes listed
 * in lib/print/config.ts — anything else is refused, so this can never be used
 * to print an arbitrary page. The permission check is the print route's own
 * `guardPage`, run as the requesting user (their cookie is forwarded), so the
 * PDF can never show what the person could not open.
 */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const refused = await refuseBeforeSetup();
  if (refused) return refused;

  const u = request.nextUrl.searchParams.get("u") ?? "";
  if (!u.startsWith("/") || u.startsWith("//")) {
    return NextResponse.json({ error: "bad target" }, { status: 400 });
  }
  const target = new URL(u, "http://internal");
  const type = docTypeForPath(target.pathname);
  if (!type) return NextResponse.json({ error: "bad target" }, { status: 400 });

  target.searchParams.set(RENDER_PARAM, "1");
  const opts = optionsFromQuery(
    type,
    Object.fromEntries(target.searchParams),
    defaultOptions(type, { lang: "ar" }),
  );
  const base = process.env.PRINT_INTERNAL_URL || `http://127.0.0.1:${process.env.PORT || 3000}`;

  try {
    const result = await renderPdf({
      url: `${base}${target.pathname}${target.search}`,
      cookie: request.headers.get("cookie") ?? "",
      paper: opts.paper,
    });
    if (!result.ok) {
      return NextResponse.json({ error: "render failed" }, { status: result.status });
    }
    // A vendor's own reference can hold anything ("INVOICE NO : 2026/04"):
    // keep it readable but legal as a file name on every OS.
    const safe = result.fileName.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim() || "document";
    const fileName = `${safe}.pdf`;
    return new NextResponse(Buffer.from(result.pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Cache-Control": "no-store",
        "X-Print-Filename": encodeURIComponent(fileName),
        "X-Print-Overflow": result.overflow ? "1" : "0",
      },
    });
  } catch (error) {
    if (error instanceof PrintBusyError) {
      return NextResponse.json({ error: "busy" }, { status: 503 });
    }
    logger.error("print: PDF render failed", { err: error, path: target.pathname });
    return NextResponse.json({ error: "render failed" }, { status: 500 });
  }
}
