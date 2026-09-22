"use client";

import { X } from "lucide-react";
import { useTableUrl } from "@/components/data-table/use-table-url";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";

/**
 * Which parts the pricing screen loads. Chips and dropdowns that apply the
 * moment they change — this replaced a form with a submit button whose dropdown
 * labels just repeated their first option ("All categories").
 *
 * These change WHICH products load, so they live in the URL. Text search is not
 * here: it filters the loaded rows in the table without a round trip, so it
 * never throws away a margin someone has typed.
 */
export function PricingFilters({
  view,
  driftCount,
  categoryId,
  manufacturerId,
  categories,
  manufacturers,
  labels,
  help,
}: {
  view: "drifted" | "all";
  driftCount: number;
  categoryId: string;
  manufacturerId: string;
  categories: { id: string; label: string; depth: number }[];
  manufacturers: { id: string; label: string }[];
  labels: {
    show: { drifted: string; all: string };
    filters: { category: string; manufacturer: string };
    allCategories: string;
    allManufacturers: string;
    clear: string;
  };
  /** Explains "out of step" — jargon this app invented. */
  help?: React.ReactNode;
}) {
  const updateUrl = useTableUrl();
  const narrowed = Boolean(categoryId || manufacturerId);

  return (
    <div className="flex flex-wrap items-center gap-2">
      {(["drifted", "all"] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          // "drifted" is the default, so it is the absence of the param; the
          // old `?drifted=1` links from the banner still land here.
          onClick={() => updateUrl({ show: v === "all" ? "all" : null, drifted: null })}
          className={cn(
            "rounded-full border px-3.5 py-1.5 text-sm transition-colors",
            view === v ? "border-foreground bg-foreground text-background" : "hover:border-ring",
          )}
        >
          {labels.show[v]}
          {v === "drifted" && (
            <span className={cn("ms-1.5 tabular-nums", view === v ? "opacity-80" : "text-muted-foreground")}>
              {driftCount}
            </span>
          )}
        </button>
      ))}
      {help}

      <span className="mx-1 hidden h-6 w-px bg-border sm:block" />

      <Select
        aria-label={labels.filters.category}
        value={categoryId}
        className="h-9 w-auto"
        onChange={(e) => updateUrl({ category: e.target.value || null })}
      >
        <option value="">{labels.allCategories}</option>
        {categories.map((c) => (
          <option key={c.id} value={c.id}>
            {"— ".repeat(c.depth)}
            {c.label}
          </option>
        ))}
      </Select>
      <Select
        aria-label={labels.filters.manufacturer}
        value={manufacturerId}
        className="h-9 w-auto"
        onChange={(e) => updateUrl({ manufacturer: e.target.value || null })}
      >
        <option value="">{labels.allManufacturers}</option>
        {manufacturers.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
      </Select>
      {narrowed && (
        <button
          type="button"
          onClick={() => updateUrl({ category: null, manufacturer: null })}
          className="flex items-center gap-1 rounded-md px-2 py-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <X className="size-3.5" />
          {labels.clear}
        </button>
      )}
    </div>
  );
}
