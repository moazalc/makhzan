"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Check, ChevronDown, ListFilter, X } from "lucide-react";
import { useCurrencies, useI18n } from "@/components/providers/i18n-provider";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { Locale } from "@/lib/i18n/config";
import { useTableUrl } from "./use-table-url";
import type { FilterDef, FilterOption } from "./filter-types";

// The generic, URL-synced filter toolbar. Renders one chip per FilterDef and
// writes selections straight to the query string (resetting page to 1) via the
// same write-path as search/sort. Reads its current state from the URL, so it
// stays in sync with back/forward and shared links with no local state.

/**
 * A currency filter offers what the company uses, and with one currency there is
 * nothing to filter. Here, so no list page can forget it.
 */
function useOffered(defs: FilterDef[]): FilterDef[] {
  const codes: string[] = useCurrencies();
  return defs.flatMap((def) => {
    if (def.id !== "currency" || !("options" in def)) return [def];
    return codes.length < 2 ? [] : [{ ...def, options: def.options.filter((o) => codes.includes(o.value)) }];
  });
}

export function DataTableFilters({ defs: all }: { defs: FilterDef[] }) {
  const defs = useOffered(all);
  const { locale, dict } = useI18n();
  const t = dict.dataTable.filters;
  const searchParams = useSearchParams();
  const updateUrl = useTableUrl();

  const anyActive = defs.some((def) => {
    if (def.type === "date-range") {
      return (
        searchParams.get(`${def.id}From`) || searchParams.get(`${def.id}To`)
      );
    }
    return (searchParams.get(def.id) ?? "") !== "";
  });

  function reset() {
    const updates: Record<string, null> = { page: null };
    for (const def of defs) {
      if (def.type === "date-range") {
        updates[`${def.id}From`] = null;
        updates[`${def.id}To`] = null;
      } else {
        updates[def.id] = null;
      }
    }
    updateUrl(updates);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {defs.map((def) => {
        switch (def.type) {
          case "select":
          case "multi-select":
            return <OptionsFilter key={def.id} def={def} locale={locale} t={t} />;
          case "boolean":
            return <BooleanFilter key={def.id} def={def} locale={locale} />;
          case "date-range":
            return <DateRangeFilter key={def.id} def={def} locale={locale} t={t} />;
        }
      })}

      {anyActive && (
        <button
          type="button"
          onClick={reset}
          className="flex items-center gap-1 rounded-md px-2 py-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <X className="size-3.5" />
          {t.reset}
        </button>
      )}
    </div>
  );
}

type FilterChipProps = {
  active: boolean;
  label: string;
  badge?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
};

// The shared chip shell: an outline button trigger that shows a filter icon,
// label and (when active) a value/count badge, opening a popover panel.
function FilterChip({ active, label, badge, children, className }: FilterChipProps) {
  return (
    <Popover>
      <PopoverTrigger
        className={cn(
          buttonVariants({ variant: "outline", size: "sm" }),
          "border-dashed",
          active && "border-solid",
        )}
      >
        <ListFilter className="size-3.5 text-muted-foreground" />
        {label}
        {badge}
        <ChevronDown className="size-3.5 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" className={cn("p-2", className)}>
        {children}
      </PopoverContent>
    </Popover>
  );
}

function CountBadge({ children }: { children: React.ReactNode }) {
  return (
    <span className="ms-1 rounded bg-primary/10 px-1.5 text-xs font-medium text-primary">
      {children}
    </span>
  );
}

// Single- and multi-select share one checkbox-list panel; single-select simply
// replaces the selection instead of toggling.
/** Option lists longer than this get a box to type into. */
const SEARCHABLE_FROM = 8;

function OptionsFilter({
  def,
  locale,
  t,
}: {
  def: Extract<FilterDef, { type: "select" | "multi-select" }>;
  locale: Locale;
  t: { clear: string; findOption: string };
}) {
  const searchParams = useSearchParams();
  const updateUrl = useTableUrl();
  const multi = def.type === "multi-select";
  const [find, setFind] = useState("");

  const selected = new Set(
    (searchParams.get(def.id) ?? "").split(",").filter(Boolean),
  );

  function commit(values: string[]) {
    updateUrl({ [def.id]: values.length ? values.join(",") : null, page: null });
  }

  function toggle(option: FilterOption) {
    if (!multi) {
      commit(selected.has(option.value) ? [] : [option.value]);
      return;
    }
    const next = new Set(selected);
    if (next.has(option.value)) next.delete(option.value);
    else next.add(option.value);
    commit([...next]);
  }

  const badge =
    selected.size === 0 ? undefined : multi ? (
      <CountBadge>{selected.size}</CountBadge>
    ) : (
      <CountBadge>
        {def.options.find((o) => selected.has(o.value))?.label[locale]}
      </CountBadge>
    );

  return (
    <FilterChip active={selected.size > 0} label={def.label[locale]} badge={badge}>
      {/* A long list (a period's customers, its products) is found by typing,
          not by scrolling. Picked options stay visible whatever is typed. */}
      {def.options.length > SEARCHABLE_FROM && (
        <Input
          value={find}
          onChange={(e) => setFind(e.target.value)}
          placeholder={t.findOption}
          aria-label={t.findOption}
          className="mb-1 h-8"
          autoFocus
        />
      )}
      <ul className="max-h-72 min-w-40 space-y-0.5 overflow-y-auto">
        {def.options
          .filter(
            (option) =>
              !find ||
              selected.has(option.value) ||
              option.label[locale].toLocaleLowerCase().includes(find.trim().toLocaleLowerCase()),
          )
          .map((option) => {
          const on = selected.has(option.value);
          return (
            <li key={option.value}>
              <button
                type="button"
                onClick={() => toggle(option)}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
              >
                <span
                  className={cn(
                    "grid size-4 shrink-0 place-items-center rounded border",
                    on
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-input",
                  )}
                >
                  {on && <Check className="size-3" />}
                </span>
                {option.label[locale]}
              </button>
            </li>
          );
        })}
      </ul>
      {selected.size > 0 && (
        <button
          type="button"
          onClick={() => commit([])}
          className="mt-1 w-full rounded-md border-t px-2 py-1.5 text-center text-xs text-muted-foreground hover:text-foreground"
        >
          {t.clear}
        </button>
      )}
    </FilterChip>
  );
}

function BooleanFilter({
  def,
  locale,
}: {
  def: Extract<FilterDef, { type: "boolean" }>;
  locale: Locale;
}) {
  const searchParams = useSearchParams();
  const updateUrl = useTableUrl();
  const on = searchParams.get(def.id) === "1";

  return (
    <button
      type="button"
      onClick={() => updateUrl({ [def.id]: on ? null : "1", page: null })}
      className={cn(
        buttonVariants({ variant: "outline", size: "sm" }),
        "border-dashed",
        on && "border-solid",
      )}
    >
      <span
        className={cn(
          "grid size-4 shrink-0 place-items-center rounded border",
          on ? "border-primary bg-primary text-primary-foreground" : "border-input",
        )}
      >
        {on && <Check className="size-3" />}
      </span>
      {def.label[locale]}
    </button>
  );
}

function DateRangeFilter({
  def,
  locale,
  t,
}: {
  def: Extract<FilterDef, { type: "date-range" }>;
  locale: Locale;
  t: { from: string; to: string; clear: string };
}) {
  const searchParams = useSearchParams();
  const updateUrl = useTableUrl();
  const from = searchParams.get(`${def.id}From`) ?? "";
  const to = searchParams.get(`${def.id}To`) ?? "";
  const active = Boolean(from || to);

  const badge =
    active && from && to ? (
      <CountBadge>{`${from} → ${to}`}</CountBadge>
    ) : active ? (
      <CountBadge>{from || to}</CountBadge>
    ) : undefined;

  return (
    <FilterChip active={active} label={def.label[locale]} badge={badge} className="min-w-56">
      <div className="space-y-2 p-1">
        <label className="block space-y-1 text-xs text-muted-foreground">
          {t.from}
          <Input
            type="date"
            value={from}
            max={to || undefined}
            onChange={(e) =>
              updateUrl({ [`${def.id}From`]: e.target.value || null, page: null })
            }
          />
        </label>
        <label className="block space-y-1 text-xs text-muted-foreground">
          {t.to}
          <Input
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) =>
              updateUrl({ [`${def.id}To`]: e.target.value || null, page: null })
            }
          />
        </label>
        {active && (
          <button
            type="button"
            onClick={() =>
              updateUrl({
                [`${def.id}From`]: null,
                [`${def.id}To`]: null,
                page: null,
              })
            }
            className="w-full rounded-md px-2 py-1 text-center text-xs text-muted-foreground hover:text-foreground"
          >
            {t.clear}
          </button>
        )}
      </div>
    </FilterChip>
  );
}
