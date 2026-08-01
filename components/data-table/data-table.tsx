import { getLocale } from "@/lib/i18n/locale";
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
import { DataTableExport, type DataTableExportProps } from "./data-table-export";
import { SortableHeader } from "./sortable-header";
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
  getRowId,
  getRowHref,
  pageSizeOptions = [...DEFAULT_PAGE_SIZES],
  filters,
  toolbar,
  export: exportProps,
}: DataTableProps<Row>) {
  const locale = await getLocale();
  const t = (await getDictionary(locale)).dataTable;
  const count = computePageCount(total, pageSize);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
          <DataTableSearch
            value={searchValue}
            placeholder={t.searchPlaceholder}
            clearLabel={t.clear}
          />
          {filters && filters.length > 0 && (
            <DataTableFilters defs={filters} />
          )}
        </div>
        <div className="flex items-center gap-2">
          {exportProps && <DataTableExport {...exportProps} />}
          {toolbar}
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/10">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              {columns.map((col) => (
                <th
                  key={col.id}
                  className={cn(
                    "whitespace-nowrap px-3 py-2 text-start font-medium",
                    col.align === "end" && "text-end",
                  )}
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
                <td
                  colSpan={columns.length}
                  className="px-3 py-12 text-center text-muted-foreground"
                >
                  {t.empty}
                </td>
              </tr>
            ) : (
              rows.map((row) => {
                const href = getRowHref?.(row) ?? null;
                const cells = columns.map((col) => (
                  <td
                    key={col.id}
                    className={cn(
                      "px-3 py-2 align-middle",
                      col.align === "end" && "text-end tabular-nums",
                    )}
                  >
                    {col.cell(row, { locale })}
                  </td>
                ));
                const rowClass = "border-t border-foreground/5 transition-colors hover:bg-muted/40";
                return href ? (
                  <DataTableRow key={getRowId(row)} href={href} className={rowClass}>
                    {cells}
                  </DataTableRow>
                ) : (
                  <tr key={getRowId(row)} className={rowClass}>
                    {cells}
                  </tr>
                );
              })
            )}
          </tbody>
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
