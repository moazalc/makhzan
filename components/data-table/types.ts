import type { ReactNode } from "react";
import type { Locale } from "@/lib/i18n/config";

/** Passed to every cell so renderers can localize without a hook (the table is
 * a Server Component). */
export type CellContext = { locale: Locale };

/**
 * A single column in the generic table. `id` doubles as the sort key, so a
 * `sortable` column's `id` must match a field in the list's sort allowlist.
 */
export type Column<Row> = {
  id: string;
  header: Record<Locale, string>;
  cell: (row: Row, ctx: CellContext) => ReactNode;
  sortable?: boolean;
  /** Logical alignment — "end" for numbers/dates/money (RTL-correct). */
  align?: "start" | "end";
};
