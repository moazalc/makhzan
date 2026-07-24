import type { FilterDef, ParsedFilters, FilterValue } from "./filter-types";

// URL → typed filter state, the filter sibling of parseListParams. Every value
// is validated against its def (options allowlist, date format) so the result
// is safe to translate into a Prisma `where`. Every def gets an entry, empty
// when unset, so consumers can read `filters[id]` without null checks.

type RawParams = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function validDate(raw: string | undefined): string | undefined {
  if (!raw || !DATE_RE.test(raw)) return undefined;
  const time = Date.parse(raw);
  return Number.isNaN(time) ? undefined : raw;
}

export function parseFilters(
  raw: RawParams,
  defs: readonly FilterDef[],
): ParsedFilters {
  const out: ParsedFilters = {};

  for (const def of defs) {
    const value: FilterValue = { values: [] };

    if (def.type === "select") {
      const allowed = new Set(def.options.map((o) => o.value));
      const v = first(raw[def.id]);
      if (v && allowed.has(v)) value.values = [v];
    } else if (def.type === "multi-select") {
      const allowed = new Set(def.options.map((o) => o.value));
      const v = first(raw[def.id]) ?? "";
      const seen = new Set<string>();
      for (const part of v.split(",")) {
        const token = part.trim();
        if (token && allowed.has(token) && !seen.has(token)) {
          seen.add(token);
          value.values.push(token);
        }
      }
    } else if (def.type === "boolean") {
      if (first(raw[def.id]) === "1") value.values = ["1"];
    } else if (def.type === "date-range") {
      value.from = validDate(first(raw[`${def.id}From`]));
      value.to = validDate(first(raw[`${def.id}To`]));
    }

    out[def.id] = value;
  }

  return out;
}

/** True when any filter carries a selection — drives the "Reset" affordance. */
export function hasActiveFilters(filters: ParsedFilters): boolean {
  return Object.values(filters).some(
    (v) => v.values.length > 0 || v.from || v.to,
  );
}

/**
 * Selected values of a select/multi-select/boolean filter, or undefined when
 * empty — shaped for `where.field = { in: … }`. The cast lets callers narrow to
 * their own enum, safe because parseFilters already validated against options.
 */
export function selectedValues<T extends string = string>(
  value: FilterValue | undefined,
): T[] | undefined {
  return value && value.values.length ? (value.values as T[]) : undefined;
}

/**
 * A date-range filter as concrete Date bounds — `from` at the start of its day,
 * `to` at the end — ready for `where.field = { gte, lte }`. Missing ends are
 * left undefined so an open-ended range works.
 */
export function dateBounds(value: FilterValue | undefined): {
  from?: Date;
  to?: Date;
} {
  const out: { from?: Date; to?: Date } = {};
  if (value?.from) out.from = new Date(`${value.from}T00:00:00.000`);
  if (value?.to) out.to = new Date(`${value.to}T23:59:59.999`);
  return out;
}
