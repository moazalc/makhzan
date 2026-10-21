import { parseListParams, type Sort } from "@/lib/list-params";
import type { Column } from "@/components/data-table/types";

// ---------------------------------------------------------------------------
// A report's rows as a table page: sort, then slice. In memory, because a
// report's rows are already aggregated — at most one per document in the
// period — and the query that made them is the expensive part.
//
// A column sorts by its export value, which is already the plain number or
// text behind what the cell renders, so any column can be sorted without a
// second definition of what it means.
// ---------------------------------------------------------------------------

export const REPORT_PAGE_SIZES = [50, 100, 200] as const;

const SORT_CTX = { locale: "en", calendar: "gregorian" } as const;

export function parseReportTable<Row>(
  raw: Record<string, string | string[] | undefined>,
  columns: Column<Row>[],
) {
  return parseListParams(raw, {
    sortable: columns.filter((c) => c.exportValue).map((c) => c.id),
    pageSizeOptions: REPORT_PAGE_SIZES,
  });
}

/** Unsorted keeps the report's own order (newest first, biggest first…). */
export function sortReportRows<Row>(rows: Row[], columns: Column<Row>[], sort: Sort | null): Row[] {
  const column = sort ? columns.find((c) => c.id === sort.field) : undefined;
  if (!sort || !column?.exportValue) return rows;
  const value = (row: Row) => {
    const v = column.exportValue!(row, SORT_CTX);
    return v instanceof Date ? v.getTime() : v;
  };
  const dir = sort.dir === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    // Blanks (an unknown cost) sink to the bottom whichever way the column runs.
    if (x === null || x === undefined || x === "") return y === null || y === undefined || y === "" ? 0 : 1;
    if (y === null || y === undefined || y === "") return -1;
    return dir * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y)));
  });
}
