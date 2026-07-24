import type { Locale } from "@/lib/i18n/config";

// Declarative filter config for a list view — the filter counterpart to the
// column + sort-allowlist config. Each list declares its own `FilterDef[]`; the
// generic toolbar renders whatever the config says and the shared parser reads
// it back from the URL, validated against these defs before it reaches Prisma.

export type FilterOption = {
  value: string;
  label: Record<Locale, string>;
};

type Base = {
  /** URL param key + identifier. Must be unique within a list. */
  id: string;
  label: Record<Locale, string>;
};

export type FilterDef =
  // One value from `options` (or none). URL: `?id=value`.
  | (Base & { type: "select"; options: FilterOption[] })
  // Any subset of `options`. URL: `?id=a,b,c`.
  | (Base & { type: "multi-select"; options: FilterOption[] })
  // On/off. URL: `?id=1` when on.
  | (Base & { type: "boolean" })
  // Inclusive from/to dates (yyyy-mm-dd). URL: `?idFrom=…&idTo=…`.
  | (Base & { type: "date-range" });

/** Normalized parsed value for one filter — uniform shape across every type. */
export type FilterValue = {
  /** Selected option values. Single-select has ≤1; boolean is `["1"]` when on. */
  values: string[];
  /** date-range only. */
  from?: string;
  to?: string;
};

/** Every def id maps to an entry (empty when unset), so consumers never null-check. */
export type ParsedFilters = Record<string, FilterValue>;
