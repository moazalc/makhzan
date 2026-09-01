import "server-only";
import { command } from "@/lib/command";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { getReportMeta } from "./catalogue";

// ---------------------------------------------------------------------------
// Saved views: a name and a query string.
//
// The whole feature is this small because a report's entire state lives in its
// URL. That is the seam the engine's URL rule was protecting, and this is what
// it buys — no serialisation format of its own, so nothing to migrate when a
// report gains a parameter.
//
// It is in the first batch because the catalogue beyond the first three reports
// is unknown, and this is the instrument by which it gets discovered. A view
// somebody names is a requirement in their own words. `useCount` and
// `lastUsedAt` separate what was asked for from what is actually opened, and
// only the second list is a roadmap.
//
// PERMISSIONS: a saved view inherits its report's keys exactly and grants
// nothing. Saving one demands every permission the report demands, and listing
// filters on the same set — so a shared view can never become a way to reach
// numbers the report itself would refuse.
// ---------------------------------------------------------------------------

export class SavedViewError extends Error {
  constructor(public code: "UNKNOWN_REPORT" | "NAME_REQUIRED") {
    super(code);
    this.name = "SavedViewError";
  }
}

export type SavedViewInput = {
  reportKey: string;
  name: string;
  query: string;
  /** Null (the default) shares the view with everyone who can open the report. */
  ownerId?: string | null;
};

export type SavedView = {
  id: string;
  reportKey: string;
  name: string;
  query: string;
  useCount: number;
  lastUsedAt: Date | null;
};

/**
 * The query string in ONE shape.
 *
 * The address bar hands you "?a=b" and URLSearchParams hands you "a=b". Storing
 * both spellings would make two identical views look like different ones — and
 * telling them apart is the entire signal this table exists to carry.
 */
const normalize = (query: string) => query.trim().replace(/^\?/, "");

/** The report's own permissions, or a throw for a key that is not catalogued. */
function permissionsFor(reportKey: string) {
  const report = getReportMeta(reportKey);
  // A view pointing at a report that does not exist would render a card on the
  // hub that 404s when pressed.
  if (!report) throw new SavedViewError("UNKNOWN_REPORT");
  return report.permissions;
}

const saveViewCmd = command({
  // The envelope needs one key up front; the report's own keys are enforced
  // inside, where the report is known.
  permission: "reports:read",
  audit: { action: "report-view.create", entityType: "SavedReportView" },
  async handler(ctx, input: SavedViewInput) {
    const permissions = permissionsFor(input.reportKey);
    for (const key of permissions) await enforce(key);

    const name = input.name.trim();
    if (!name) throw new SavedViewError("NAME_REQUIRED");

    const view = await ctx.tx.savedReportView.create({
      data: {
        reportKey: input.reportKey,
        name,
        query: normalize(input.query),
        ownerId: input.ownerId ?? null,
      },
    });
    ctx.audit({ entityId: view.id, after: { name, reportKey: input.reportKey } });
    return view;
  },
});

export async function saveView(input: SavedViewInput): Promise<SavedView> {
  // Validated before the envelope so an unknown key is a plain error rather
  // than a FORBIDDEN audit row about a report that does not exist.
  permissionsFor(input.reportKey);
  return saveViewCmd(input);
}

export const deleteSavedView = command({
  permission: "reports:read",
  audit: { action: "report-view.delete", entityType: "SavedReportView" },
  async handler(ctx, id: string) {
    const view = await ctx.tx.savedReportView.findUnique({ where: { id } });
    if (!view) return null;
    for (const key of permissionsFor(view.reportKey)) await enforce(key);

    await ctx.tx.savedReportView.delete({ where: { id } });
    ctx.audit({ entityId: id, before: { name: view.name, reportKey: view.reportKey } });
    return view;
  },
});

/**
 * The saved views for one report, most-used first.
 *
 * Returns nothing rather than throwing when the viewer cannot open the report:
 * the hub renders what someone can use, and a denial from a list that has
 * nothing to show them is noise.
 */
export async function listSavedViews(reportKey: string): Promise<SavedView[]> {
  const report = getReportMeta(reportKey);
  if (!report) return [];

  const viewer = await getCurrentUser();
  if (!report.permissions.every((key) => can(viewer, key))) return [];

  return prisma.savedReportView.findMany({
    where: {
      reportKey,
      // Mine, or shared with everyone. Deliberately the whole sharing model
      // until the saved-view list itself argues for more.
      OR: [{ ownerId: null }, { ownerId: viewer?.id ?? "" }],
    },
    // Most-opened first: the list doubles as the ranking of what people
    // actually use, which is the point of counting at all.
    orderBy: [{ useCount: "desc" }, { createdAt: "asc" }],
    select: {
      id: true,
      reportKey: true,
      name: true,
      query: true,
      useCount: true,
      lastUsedAt: true,
    },
  });
}

/**
 * Records that a view was opened, and hands back its query.
 *
 * Deliberately NOT a `command()`: opening a view is a read of a report, and one
 * audit row per open would dwarf every other row in that table — the same
 * reason the reports themselves write none. The counter is the instrumentation;
 * the audit log is the record of change.
 */
export async function openSavedView(id: string): Promise<SavedView | null> {
  const existing = await prisma.savedReportView.findUnique({ where: { id } });
  if (!existing) return null;

  for (const key of permissionsFor(existing.reportKey)) await enforce(key);

  return prisma.savedReportView.update({
    where: { id },
    data: { useCount: { increment: 1 }, lastUsedAt: new Date() },
    select: {
      id: true,
      reportKey: true,
      name: true,
      query: true,
      useCount: true,
      lastUsedAt: true,
    },
  });
}
