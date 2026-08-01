import { getLocale } from "@/lib/i18n/locale";
import { cn } from "@/lib/utils";
import type { Column } from "./types";
import {
  TABLE,
  TABLE_FRAME,
  TABLE_HEAD,
  TD,
  TD_EMPTY,
  TH,
  TR,
} from "./table-chrome";

type StaticTableProps<Row> = {
  columns: Column<Row>[];
  rows: Row[];
  getRowId: (row: Row) => string;
  emptyLabel?: string;
};

// The presentational sibling of DataTable, for fixed in-page sub-tables —
// invoice lines, receipt lines, and the like. Same `Column<Row>` contract and
// the same chrome, but no search, sorting, or URL-driven pagination: those only
// make sense for a top-level list, and forcing them onto an embedded table
// would put a stray search box and pager on a handful of rows. Server Component
// like DataTable, so cells can format money/dates without a client hook.
export async function StaticTable<Row>({
  columns,
  rows,
  getRowId,
  emptyLabel,
}: StaticTableProps<Row>) {
  const locale = await getLocale();

  return (
    <div className={TABLE_FRAME}>
      <table className={TABLE}>
        <thead className={TABLE_HEAD}>
          <tr>
            {columns.map((col) => (
              <th
                key={col.id}
                className={cn(TH, col.align === "end" && "text-end")}
              >
                {col.header[locale]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className={TD_EMPTY}>
                {emptyLabel}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={getRowId(row)} className={TR}>
                {columns.map((col) => (
                  <td
                    key={col.id}
                    className={cn(
                      TD,
                      col.align === "end" && "text-end tabular-nums",
                    )}
                  >
                    {col.cell(row, { locale })}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
