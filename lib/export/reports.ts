import "server-only";
import { allRunnableReports } from "@/modules/reports/registry";
import { resolveReport, runReport, toSearch } from "@/modules/reports/resolve";
import { parseReportTable, sortReportRows } from "@/modules/reports/table";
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

async function paramsFrom(report: AnyReport, raw: RawParams, withFilters = true) {
  return (await resolveReport(report, toSearch(raw), { withFilters })).params;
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
    // Empty here: the columns depend on the view, so `load` parses the sort
    // itself against them — the file comes out in the order the screen shows.
    sortable: [],
    columns: async (raw) => report.columns(await paramsFrom(report, raw, false)),
    load: async ({ raw, params }) => {
      const resolved = await paramsFrom(report, raw);
      const result = await runReport(report, resolved);
      // The table's sort, as on screen. Parsed here against the report's own
      // columns: they depend on the view, so the resource cannot list them.
      const columns = report.columns(resolved);
      const rows = sortReportRows(result.rows, columns, parseReportTable(raw, columns).sort);
      // Reports are pre-aggregated and small, so the endpoint's chunked reader
      // is bypassed and the page window is applied here instead. The 50k cap
      // stays as a backstop rather than as a real limit.
      const start = (params.page - 1) * params.pageSize;
      return {
        rows: rows.slice(start, start + params.pageSize),
        total: rows.length,
      };
    },
  });
}

/** `report-<key>` → resource, for merging into EXPORTABLES. */
export const REPORT_EXPORTS: Record<string, AnyExportResource> = Object.fromEntries(
  allRunnableReports().map((report) => [`report-${report.key}`, reflect(report)]),
);
