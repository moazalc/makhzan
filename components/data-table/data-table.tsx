import { getLocale } from "@/lib/i18n/locale";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  pageCount as computePageCount,
  DEFAULT_PAGE_SIZES,
  type Sort,
} from "@/lib/list-params";
import { cn } from "@/lib/utils";
import { DataTableSearch } from "./data-table-search";
import { DataTableFilters } from "./data-table-filters";
import { DataTablePagination } from "./data-table-pagination";
import { DataTableRow } from "./data-table-row";
import { DataTableColumns, HiddenColumnsStyle } from "./data-table-columns";
import { DataTableExport, type DataTableExportProps } from "./data-table-export";
import { SortableHeader } from "./sortable-header";
import {
  TABLE,
  TABLE_FRAME,
  TABLE_HEAD,
  TD,
  TD_EMPTY,
  TH,
  TR,
} from "./table-chrome";
import type { Column } from "./types";
import type { FilterDef } from "./filter-types";

type DataTableProps<Row> = {
  columns: Column<Row>[];
  rows: Row[];
  total: number;
  page: number;
  pageSize: number;
  sort: Sort | null;
  searchValue: string;
  /**
   * False leaves the search box out, for a list whose order or figures a
   * search would falsify (an account ledger's running balance). Default true.
   */
  searchable?: boolean;
  getRowId: (row: Row) => string;
  /**
   * Makes the whole row open this href — the global way into a detail page.
   * Return null for a row that has nowhere to go (and omit the prop entirely on
   * a list whose records have no detail page, like the audit log).
   */
  getRowHref?: (row: Row) => string | null;
  pageSizeOptions?: number[];
  /** Declarative filter chips (select/multi/boolean/date-range), URL-synced. */
  filters?: FilterDef[];
  /** Optional extra controls ("New" button, etc.) rendered next to search. */
  toolbar?: React.ReactNode;
  /**
   * Enables the CSV/Excel menu, pointing at /api/export/<resource> with this
   * page's current URL params. The columns that end up in the file are the ones
   * declaring an `exportValue` (see ./types.ts).
   */
  export?: DataTableExportProps;
  /**
   * A totals row under the table, keyed by column id — only the columns that
   * have a total. The first column reads "Total" unless given. Totals are the
   * caller's to compute, over the WHOLE filtered list, not just this page.
   */
  totals?: Partial<Record<string, React.ReactNode>>;
};

// The one generic table (architecture §8). Server Component: it renders the
// markup and localizes chrome/headers; all interactivity lives in the child
// client controls, which only rewrite the URL. It never fetches data.
export async function DataTable<Row>({
  columns,
  rows,
  total,
  page,
  pageSize,
  sort,
  searchValue,
  searchable = true,
  getRowId,
  getRowHref,
  pageSizeOptions = [...DEFAULT_PAGE_SIZES],
  filters,
  toolbar,
  export: exportProps,
  totals,
}: DataTableProps<Row>) {
  const locale = await getLocale();
  const calendar = await getCalendar();
  const t = (await getDictionary(locale)).dataTable;
  const count = computePageCount(total, pageSize);
  // Every column but the first (the row's identity) can be hidden, unless it
  // has no header to name it in the menu (an actions column).
  const hideable = columns
    .slice(1)
    .map((col) => ({ id: col.id, label: col.header[locale] }))
    .filter((col) => col.label.trim() !== "");

  return (
    <div data-slot="data-table" className="space-y-4">
      <HiddenColumnsStyle />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
          {searchable && (
            <DataTableSearch
              value={searchValue}
              placeholder={t.searchPlaceholder}
              clearLabel={t.clear}
            />
          )}
          {filters && filters.length > 0 && (
            <DataTableFilters defs={filters} />
          )}
        </div>
        <div className="flex items-center gap-2">
          {hideable.length > 0 && <DataTableColumns columns={hideable} labels={t.columns} />}
          {exportProps && <DataTableExport {...exportProps} />}
          {toolbar}
        </div>
      </div>

      <div className={TABLE_FRAME}>
        <table className={TABLE}>
          <thead className={TABLE_HEAD}>
            <tr>
              {columns.map((col) => (
                <th
                  key={col.id}
                  data-col={col.id}
                  className={cn(TH, col.align === "end" && "text-end")}
                >
                  {col.sortable ? (
                    <SortableHeader
                      field={col.id}
                      label={col.header[locale]}
                      currentField={sort?.field ?? null}
                      currentDir={sort?.dir ?? null}
                      align={col.align}
                    />
                  ) : (
                    col.header[locale]
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className={TD_EMPTY}>
                  {t.empty}
                </td>
              </tr>
            ) : (
              rows.map((row) => {
                const href = getRowHref?.(row) ?? null;
                const cells = columns.map((col) => (
                  <td
                    key={col.id}
                    data-col={col.id}
                    className={cn(
                      TD,
                      col.align === "end" && "text-end tabular-nums",
                    )}
                  >
                    {col.cell(row, { locale, calendar })}
                  </td>
                ));
                return href ? (
                  <DataTableRow key={getRowId(row)} href={href} className={TR}>
                    {cells}
                  </DataTableRow>
                ) : (
                  <tr key={getRowId(row)} className={TR}>
                    {cells}
                  </tr>
                );
              })
            )}
          </tbody>
          {totals && rows.length > 0 && (
            <tfoot className="border-t-2 border-border bg-muted/40">
              <tr>
                {columns.map((col, i) => (
                  <td
                    key={col.id}
                    data-col={col.id}
                    className={cn(
                      TD,
                      "font-semibold",
                      col.align === "end" && "text-end tabular-nums",
                    )}
                  >
                    {totals[col.id] ?? (i === 0 ? t.total : null)}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <DataTablePagination
        page={page}
        pageCount={count}
        pageSize={pageSize}
        total={total}
        pageSizeOptions={pageSizeOptions}
        labels={{
          rowsPerPage: t.rowsPerPage,
          of: t.of,
          previous: t.previous,
          next: t.next,
        }}
      />
    </div>
  );
}
