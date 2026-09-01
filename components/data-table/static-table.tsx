import { getLocale } from "@/lib/i18n/locale";
import { getCalendar } from "@/lib/calendar/calendar";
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
  /**
   * Rows rendered in a `<tfoot>` — totals, a closing balance. They belong
   * INSIDE the table because they have to line up with its columns, which a
   * sibling element underneath cannot be made to do reliably. Compose them from
   * `StaticTableFootCell` so the chrome matches. Rendered even when `rows` is
   * empty: a statement block with no movement still has a closing balance.
   */
  footer?: React.ReactNode;
};

/** A `<tfoot>` cell with the table's own chrome. */
export function StaticTableFootCell({
  align,
  colSpan,
  emphasis,
  children,
}: {
  align?: "start" | "end";
  colSpan?: number;
  /** Bumps the weight for the row that carries the closing figure. */
  emphasis?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <td
      colSpan={colSpan}
      className={cn(
        TD,
        align === "end" && "text-end tabular-nums",
        emphasis && "font-semibold",
      )}
    >
      {children}
    </td>
  );
}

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
  footer,
}: StaticTableProps<Row>) {
  const locale = await getLocale();
  const calendar = await getCalendar();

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
                    {col.cell(row, { locale, calendar })}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
        {footer && (
          <tfoot className="border-t-2 border-border bg-muted/40">{footer}</tfoot>
        )}
      </table>
    </div>
  );
}
