"use client";

import { useSearchParams } from "next/navigation";
import { Columns3 } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { HIDE_PARAM, hiddenColumnsCss, parseHidden } from "./hidden-columns";
import { useTableUrl } from "./use-table-url";

// The "Columns" menu: tick a column off and it disappears from the table AND
// from the export. State is `?hide=` in the URL (see ./hidden-columns.ts).

export function DataTableColumns({
  columns,
  labels,
}: {
  /** The columns the person may hide — the table's first column is never offered. */
  columns: { id: string; label: string }[];
  labels: { label: string; showAll: string };
}) {
  const searchParams = useSearchParams();
  const setParams = useTableUrl();
  const hidden = parseHidden(searchParams.get(HIDE_PARAM));

  const toggle = (id: string, visible: boolean) => {
    const next = new Set(hidden);
    if (visible) next.delete(id);
    else next.add(id);
    // replace, not push: hiding a column is not a page the Back button should revisit.
    setParams({ [HIDE_PARAM]: [...next].join(",") || null }, { replace: true });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
        <Columns3 />
        {labels.label}
        {hidden.size > 0 && (
          <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums">{hidden.size}</span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 w-56 overflow-y-auto">
        {columns.map((column) => (
          <DropdownMenuCheckboxItem
            key={column.id}
            checked={!hidden.has(column.id)}
            onCheckedChange={(checked) => toggle(column.id, checked)}
            closeOnClick={false}
          >
            {column.label}
          </DropdownMenuCheckboxItem>
        ))}
        {hidden.size > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => setParams({ [HIDE_PARAM]: null }, { replace: true })}
            >
              {labels.showAll}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The CSS that actually hides the columns. Rendered once per table. */
export function HiddenColumnsStyle() {
  const css = hiddenColumnsCss(parseHidden(useSearchParams().get(HIDE_PARAM)));
  return css ? <style>{css}</style> : null;
}
