"use client";

import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import type { SortDir } from "@/lib/list-params";
import { cn } from "@/lib/utils";
import { useTableUrl } from "./use-table-url";

// A sortable column header. Cycles asc → desc → unsorted, writing `?sort=` and
// resetting to page 1. Single-column sort: selecting a field replaces any prior.
export function SortableHeader({
  field,
  label,
  currentField,
  currentDir,
  align,
}: {
  field: string;
  label: string;
  currentField: string | null;
  currentDir: SortDir | null;
  align?: "start" | "end";
}) {
  const updateUrl = useTableUrl();
  const active = currentField === field;

  function toggle() {
    let next: string | null;
    if (!active) next = `${field}.asc`;
    else if (currentDir === "asc") next = `${field}.desc`;
    else next = null;
    updateUrl({ sort: next, page: null });
  }

  const Icon = active ? (currentDir === "asc" ? ArrowUp : ArrowDown) : ChevronsUpDown;

  return (
    <button
      type="button"
      onClick={toggle}
      className={cn(
        "-mx-1 inline-flex items-center gap-1 rounded-sm px-1 py-0.5 font-medium hover:text-foreground",
        align === "end" && "flex-row-reverse",
      )}
    >
      <span>{label}</span>
      <Icon className={cn("size-3.5", !active && "opacity-40")} />
    </button>
  );
}
