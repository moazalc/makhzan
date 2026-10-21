import "server-only";
import { getSettings } from "@/modules/settings/service";
import { allRunnableReports } from "@/modules/reports/registry";
import { parseReportParams } from "@/modules/reports/engine";
import type { AnyReport } from "@/modules/reports/types";
import { defineExport, type AnyExportResource, type RawParams } from "./types";

// ---------------------------------------------------------------------------
// Every report, reflected into an export resource. One loop, not one entry per
// report.
//
// A report already declares `columns`, a localized `title` and a `permission` —
// which is the entire ExportResource contract except `sortable`, supplied empty
// below. The `party-statement` entry proved the non-list case works; this
// generalises it, and it is why adding a report gives you its spreadsheet for
// free rather than as a second piece of work that can be forgotten.
//
// The load-bearing property is the ROUND TRIP: this re-parses the same URL the
// screen was rendered from and calls the same `run`. There is no second query,
// so the file cannot disagree with the page it was downloaded from — which is
// the worst place for a discrepancy to live, because nobody is looking at both
// at once.
// ---------------------------------------------------------------------------

/** RawParams (what the endpoint has) → URLSearchParams (what the engine reads). */
function toSearch(raw: RawParams): URLSearchParams {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    for (const entry of Array.isArray(value) ? value : [value]) search.append(key, entry);
  }
  return search;
}

async function paramsFrom(report: AnyReport, raw: RawParams) {
  const settings = await getSettings();
  return parseReportParams(
    report,
    toSearch(raw),
    {
      fiscalYearStartMonth: settings.fiscalYearStartMonth,
      timezone: settings.timezone,
      weekStartDay: settings.weekStartDay,
      baseCurrency: settings.baseCurrency,
    },
    new Date(),
  );
}

function reflect(report: AnyReport): AnyExportResource {
  // Through `defineExport` like every hand-written entry, so the one unsafe
  // row-type erasure in this module stays contained where it was designed to
  // be rather than being repeated here.
  return defineExport<unknown>({
    key: `report-${report.key}`,
    // The report's subject key. The endpoint enforces this and `data:export`;
    // every OTHER permission the report needs is enforced by `run` itself, so a
    // download can never be a route around a page the viewer cannot open.
    permission: report.permission,
    title: report.title,
    // Empty, deliberately. A report ranks its own rows — biggest debt first,
    // most valuable stock first — and a sort the reader could set from the URL
    // would produce a file ordered differently from the screen it came from.
    sortable: [],
    columns: async (raw) => report.columns(await paramsFrom(report, raw)),
    load: async ({ raw, params }) => {
      const result = await report.run(await paramsFrom(report, raw));
      // Reports are pre-aggregated and small, so the endpoint's chunked reader
      // is bypassed and the page window is applied here instead. The 50k cap
      // stays as a backstop rather than as a real limit.
      const start = (params.page - 1) * params.pageSize;
      return {
        rows: result.rows.slice(start, start + params.pageSize),
        total: result.rows.length,
      };
    },
  });
}

/** `report-<key>` → resource, for merging into EXPORTABLES. */
export const REPORT_EXPORTS: Record<string, AnyExportResource> = Object.fromEntries(
  allRunnableReports().map((report) => [`report-${report.key}`, reflect(report)]),
);
