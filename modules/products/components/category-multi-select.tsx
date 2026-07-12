"use client";

import { useState } from "react";
import { ChevronsUpDown, X } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type CategoryChoice = {
  id: string;
  name: string;
  nameEn: string | null;
  depth: number;
};

// A dropdown-style multi-select for the product↔category many-to-many. Selected
// categories show as removable chips; the dropdown lists the whole tree with
// indentation + a leader mark so parents and children are visually distinct.
// Selection is mirrored into hidden inputs so it submits with the form's
// FormData (read server-side via formData.getAll("categoryIds")).
export function CategoryMultiSelect({
  name,
  categories,
  defaultValue = [],
}: {
  name: string;
  categories: CategoryChoice[];
  defaultValue?: string[];
}) {
  const t = useDict().products;
  const [selected, setSelected] = useState<string[]>(defaultValue);
  const byId = new Map(categories.map((c) => [c.id, c]));

  const toggle = (id: string) =>
    setSelected((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id],
    );

  return (
    <div className="space-y-2">
      {selected.map((id) => (
        <input key={id} type="hidden" name={name} value={id} />
      ))}

      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((id) => {
            const c = byId.get(id);
            if (!c) return null;
            return (
              <span
                key={id}
                className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs"
              >
                {c.name}
                <button
                  type="button"
                  onClick={() => toggle(id)}
                  aria-label="×"
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </span>
            );
          })}
        </div>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            "flex h-8 w-full items-center justify-between rounded-lg border border-input bg-transparent px-2.5 py-1 text-start text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30",
          )}
        >
          <span className="text-muted-foreground">
            {t.categorySelect.placeholder}
          </span>
          <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="max-h-72 overflow-y-auto">
          {categories.map((c) => (
            <DropdownMenuCheckboxItem
              key={c.id}
              checked={selected.includes(c.id)}
              onCheckedChange={() => toggle(c.id)}
              style={{ paddingInlineStart: 8 + c.depth * 16 }}
            >
              {c.depth > 0 && (
                <span className="text-muted-foreground" aria-hidden>
                  ↳
                </span>
              )}
              <span className={c.depth === 0 ? "font-medium" : ""}>{c.name}</span>
              {c.nameEn && (
                <span className="ms-1 text-xs text-muted-foreground" dir="ltr">
                  {c.nameEn}
                </span>
              )}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
