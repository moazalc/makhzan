import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/rbac/session";
import { searchAll } from "@/modules/search/service";
import { refuseBeforeSetup } from "@/modules/setup/service";

// ---------------------------------------------------------------------------
// GET /api/search?q=…
//
// The command palette's only server call. A route handler rather than a server
// action because it is a READ that runs on every debounced keystroke: actions
// serialise behind the router and would queue the stale ones behind the fresh.
//
// A session is required and nothing else. The per-entity permission filtering
// happens inside `searchAll`, which is also where the reasoning for using
// `can()` rather than `enforce()` lives.
// ---------------------------------------------------------------------------

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const refused = await refuseBeforeSetup();
  if (refused) return refused;

  const q = new URL(request.url).searchParams.get("q") ?? "";
  const results = await searchAll(q);

  return NextResponse.json(results, {
    // Per-user results behind a stable URL: never a shared cache, and not the
    // browser's either — a hit list goes stale the moment anything is edited.
    headers: { "Cache-Control": "private, no-store" },
  });
}
