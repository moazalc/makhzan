// ---------------------------------------------------------------------------
// The export contract (spec §5.3).
//
// The whole design rests on one observation: every list page already funnels
// through `parseListParams(searchParams, { sortable })` → `service.list*()` →
// `{ rows, total }`. An export that parses the SAME searchParams and calls the
// SAME service function therefore exports exactly what the user is looking at,
// filters and sort included — without a second query per resource.
//
// So a resource here declares only the three things the endpoint cannot infer:
// which permission guards it, how its URL params map onto its list service, and
// which columns carry a spreadsheet value.
// ---------------------------------------------------------------------------

import type { Column } from "@/components/data-table/types";
import type { ListParams, Sort } from "@/lib/list-params";
import type { Locale } from "@/lib/i18n/config";
import type { Calendar } from "@/lib/calendar/config";
import type { PermissionKey } from "@/lib/rbac/permissions";

export type ExportFormat = "csv" | "xlsx";

export const EXPORT_FORMATS: readonly ExportFormat[] = ["csv", "xlsx"] as const;

export function isExportFormat(value: string | null): value is ExportFormat {
  return value === "csv" || value === "xlsx";
}

/** Everything a cell may hold. Deliberately NOT ReactNode. */
export type ExportCellValue = string | number | boolean | Date | null;

/**
 * A spreadsheet's context. Structurally a `CellContext`, because `exportValue`
 * takes one — but the calendar is PINNED to Gregorian at the one place this is
 * built (app/api/export/[resource]/route.ts) rather than following the viewer.
 * A date cell leaves as a real `Date` for Excel to format; a Hijri STRING in a
 * date column would stop being sortable, filterable or summable the moment it
 * arrived.
 */
export type ExportContext = { locale: Locale; calendar: Calendar };

/** Raw `searchParams`, the same shape the pages receive. */
export type RawParams = Record<string, string | string[] | undefined>;

/**
 * One exportable resource. `Row` is inferred per entry by `defineExport` and
 * then erased, so the registry can be a homogeneous map while each entry's
 * columns and loader stay type-checked against each other.
 */
export type ExportResource<Row> = {
  /** URL segment: /api/export/<key>. */
  key: string;
  /** The resource's own `:read` key. The endpoint enforces this AND `data:export`. */
  permission: PermissionKey;
  /** Same allowlist the page passes to `parseListParams`. */
  sortable: readonly string[];
  /** Same default the page uses, so an unsorted export matches the unsorted page. */
  defaultSort?: Sort;
  /**
   * The list's own name. Becomes the worksheet tab and the download's file name
   * (`<title>-2026-07-25.xlsx`). Arabic is expected — the endpoint sends an
   * RFC 5987 `filename*` alongside an ASCII fallback built from `key`.
   */
  title: Record<Locale, string>;
  /**
   * The page's column array. A factory takes the raw params because a few lists
   * vary their columns by context (the per-warehouse movements tab hides the
   * warehouse column, for instance).
   */
  columns: (raw: RawParams) => Column<Row>[] | Promise<Column<Row>[]>;
  /**
   * Calls the module's own list service — never a second query. `params` is the
   * page's parsed list state with `page`/`pageSize` overridden by the endpoint's
   * chunked reader, so the loader must pass them straight through.
   */
  load: (args: {
    raw: RawParams;
    params: ListParams;
  }) => Promise<{ rows: Row[]; total: number }>;
  /** Refuses (413) rather than truncating above this. */
  maxRows?: number;
};

/**
 * A resource scoped to a parent record (an account's ledger, a warehouse's
 * stock) was asked for without that parent. The endpoint answers 400: the
 * alternative is exporting every account's transactions to someone who clicked
 * a link on one account's page.
 */
export class ExportInputError extends Error {
  constructor(public readonly param: string) {
    super(`Missing required export parameter "${param}"`);
    this.name = "ExportInputError";
  }
}

export function requireParam(raw: RawParams, name: string): string {
  const value = Array.isArray(raw[name]) ? raw[name][0] : raw[name];
  if (!value) throw new ExportInputError(name);
  return value;
}

/** The registry's element type: `Row` erased to `never`, which absorbs any row. */
export type AnyExportResource = ExportResource<never>;

/**
 * Declares a resource with its row type inferred, then erases it. The cast is
 * the one unsafe step in the module and it is contained here: `columns` and
 * `load` were checked against the same `Row` on the way in.
 */
export function defineExport<Row>(
  resource: ExportResource<Row>,
): AnyExportResource {
  return resource as unknown as AnyExportResource;
}

/** Default cap. 50k rows of a wide list is already a ~15 MB workbook. */
export const DEFAULT_MAX_ROWS = 50_000;

/**
 * Rows are read in pages rather than one unbounded `findMany`, so a big export
 * never holds the whole result set of a JOIN-heavy query in memory at once —
 * the XLSX writer streams each chunk out as it arrives.
 */
export const EXPORT_CHUNK_SIZE = 1_000;

/**
 * A column that exists only in the export. Used for the handful of facts a
 * spreadsheet needs but the page does not show — a money column's currency
 * code, above all, since the export writes amounts as bare numbers so they can
 * be summed. It never renders: only the registry ever holds one.
 */
export function exportOnlyColumn<Row>(column: {
  id: string;
  header: Record<Locale, string>;
  exportValue: NonNullable<Column<Row>["exportValue"]>;
  exportFormat?: Column<Row>["exportFormat"];
  exportWidth?: number;
}): Column<Row> {
  return { ...column, cell: () => null };
}

/** The columns of a resource that actually carry a value, in page order. */
export function exportableColumns<Row>(
  columns: Column<Row>[],
): Column<Row>[] {
  return columns.filter((column) => typeof column.exportValue === "function");
}
