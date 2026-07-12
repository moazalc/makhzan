import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  pageCount as computePageCount,
  DEFAULT_PAGE_SIZES,
  type Sort,
} from "@/lib/list-params";
import { cn } from "@/lib/utils";
import { DataTableSearch } from "./data-table-search";
import { DataTablePagination } from "./data-table-pagination";
import { SortableHeader } from "./sortable-header";
import type { Column } from "./types";

type DataTableProps<Row> = {
  columns: Column<Row>[];
  rows: Row[];
  total: number;
  page: number;
  pageSize: number;
  sort: Sort | null;
  searchValue: string;
  getRowId: (row: Row) => string;
  pageSizeOptions?: number[];
  /** Optional extra controls (filters, "New" button) rendered next to search. */
  toolbar?: React.ReactNode;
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
  pageSizeOptions = [...DEFAULT_PAGE_SIZES],
  toolbar,
}: DataTableProps<Row>) {
  const locale = await getLocale();
  const t = (await getDictionary(locale)).dataTable;
  const count = computePageCount(total, pageSize);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <DataTableSearch
          value={searchValue}
          placeholder={t.searchPlaceholder}
          clearLabel={t.clear}
        />
        {toolbar}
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
              rows.map((row) => (
                <tr
                  key={getRowId(row)}
                  className="border-t border-foreground/5 transition-colors hover:bg-muted/40"
                >
                  {columns.map((col) => (
                    <td
                      key={col.id}
                      className={cn(
                        "px-3 py-2 align-middle",
                        col.align === "end" && "text-end",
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
