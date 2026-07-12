// Shared, typed parser for URL-driven list state (architecture §8). Every list
// view reads its `page` / `pageSize` / `q` / `sort` from `searchParams` through
// this, so the contract is identical across modules and safe to hand to Prisma
// (the sort field is validated against a per-list allowlist).

export type SortDir = "asc" | "desc";
export type Sort = { field: string; dir: SortDir };

export type ListParams = {
  page: number;
  pageSize: number;
  q: string;
  sort: Sort | null;
};

export type ParseListOptions = {
  /** Column ids the caller allows sorting by. Anything else is ignored. */
  sortable: readonly string[];
  defaultSort?: Sort;
  pageSizeOptions?: readonly number[];
  defaultPageSize?: number;
};

export const DEFAULT_PAGE_SIZES = [20, 50, 100] as const;

type RawParams = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function parseListParams(
  raw: RawParams,
  options: ParseListOptions,
): ListParams {
  const pageSizeOptions = options.pageSizeOptions ?? DEFAULT_PAGE_SIZES;
  const defaultPageSize = options.defaultPageSize ?? pageSizeOptions[0];

  const rawPageSize = Number(first(raw.pageSize));
  const pageSize = pageSizeOptions.includes(rawPageSize)
    ? rawPageSize
    : defaultPageSize;

  const rawPage = Number(first(raw.page));
  const page =
    Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;

  const q = (first(raw.q) ?? "").trim();
  const sort = parseSort(first(raw.sort), options.sortable, options.defaultSort);

  return { page, pageSize, q, sort };
}

function parseSort(
  raw: string | undefined,
  sortable: readonly string[],
  fallback?: Sort,
): Sort | null {
  if (!raw) return fallback ?? null;
  const dot = raw.lastIndexOf(".");
  if (dot < 0) return fallback ?? null;

  const field = raw.slice(0, dot);
  const dir = raw.slice(dot + 1);
  if (!sortable.includes(field) || (dir !== "asc" && dir !== "desc")) {
    return fallback ?? null;
  }
  return { field, dir };
}

export function serializeSort(sort: Sort): string {
  return `${sort.field}.${sort.dir}`;
}

export function offset(params: Pick<ListParams, "page" | "pageSize">): number {
  return (params.page - 1) * params.pageSize;
}

export function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}
