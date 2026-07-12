"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useTableUrl } from "./use-table-url";

export type PaginationLabels = {
  rowsPerPage: string;
  of: string; // "X–Y of Z"
  previous: string;
  next: string;
};

export function DataTablePagination({
  page,
  pageCount,
  pageSize,
  total,
  pageSizeOptions,
  labels,
}: {
  page: number;
  pageCount: number;
  pageSize: number;
  total: number;
  pageSizeOptions: number[];
  labels: PaginationLabels;
}) {
  const updateUrl = useTableUrl();

  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  function goTo(next: number) {
    const clamped = Math.min(Math.max(next, 1), pageCount);
    // page 1 is the default — drop the param to keep URLs clean.
    updateUrl({ page: clamped === 1 ? null : clamped });
  }

  function changePageSize(size: number) {
    updateUrl({ pageSize: size, page: null });
  }

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-4">
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          {labels.rowsPerPage}
          <select
            value={pageSize}
            onChange={(e) => changePageSize(Number(e.target.value))}
            className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {pageSizeOptions.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
        <span className="text-sm text-muted-foreground">
          {from}–{to} {labels.of} {total}
        </span>
      </div>

      <div className="flex items-center gap-1">
        <Button
          variant="outline"
          size="icon-sm"
          disabled={page <= 1}
          aria-label={labels.previous}
          onClick={() => goTo(page - 1)}
        >
          <ChevronLeft className="rtl:rotate-180" />
        </Button>

        {pageItems(page, pageCount).map((item, i) =>
          item === "ellipsis" ? (
            <span
              key={`e${i}`}
              className="px-1 text-sm text-muted-foreground"
            >
              …
            </span>
          ) : (
            <Button
              key={item}
              variant={item === page ? "default" : "outline"}
              size="icon-sm"
              className={cn("tabular-nums", item === page && "pointer-events-none")}
              onClick={() => goTo(item)}
            >
              {item}
            </Button>
          ),
        )}

        <Button
          variant="outline"
          size="icon-sm"
          disabled={page >= pageCount}
          aria-label={labels.next}
          onClick={() => goTo(page + 1)}
        >
          <ChevronRight className="rtl:rotate-180" />
        </Button>
      </div>
    </div>
  );
}

// Windowed page list: first, last, and current ±1, with "ellipsis" gaps.
function pageItems(current: number, count: number): (number | "ellipsis")[] {
  const delta = 1;
  const pages: number[] = [];
  for (let i = 1; i <= count; i++) {
    if (i === 1 || i === count || (i >= current - delta && i <= current + delta)) {
      pages.push(i);
    }
  }

  const items: (number | "ellipsis")[] = [];
  let prev = 0;
  for (const p of pages) {
    if (prev) {
      if (p - prev === 2) items.push(prev + 1);
      else if (p - prev > 2) items.push("ellipsis");
    }
    items.push(p);
    prev = p;
  }
  return items;
}
