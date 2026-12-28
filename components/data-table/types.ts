import type { CurrencyCode } from "@/lib/currencies";
import type { ReactNode } from "react";
import type { Locale } from "@/lib/i18n/config";
import type { Calendar } from "@/lib/calendar/config";

/** Passed to every cell so renderers can localize without a hook (the table is
 * a Server Component).
 *
 * `calendar` rides along for the same reason `locale` does: dates appear in
 * dozens of column files, and threading a parameter through each of them is
 * exactly the churn this context exists to prevent. It governs DISPLAY only —
 * `exportValue` still hands back a real `Date` (see below), so a spreadsheet
 * gets a date Excel can sum whatever the viewer prefers to read. */
export type CellContext = {
  locale: Locale;
  calendar: Calendar;
  /** The currency every total and value is stated in. */
  mainCurrency: CurrencyCode;
  /** Today's rates, "1 main = N of the code": for a balance, never for a document. */
  perMain: Record<string, string | null>;
};

/** Enough of it to render a date. */
export type DateContext = Pick<CellContext, "locale" | "calendar">;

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
  /**
   * The spreadsheet value of this cell (spec §5.3). `cell` returns a ReactNode,
   * which is useless to a CSV or an XLSX sheet, so an exportable column states
   * its plain value here: Decimal → number, Date → Date, enum → its label.
   *
   * A column WITHOUT `exportValue` is skipped by the export — that is how the
   * actions column and other pure-UI columns opt out. Adding one line here is
   * all it takes to make a new column exportable; the export registry derives
   * its columns from these arrays, so there is one source of truth.
   */
  exportValue?: (
    row: Row,
    ctx: DateContext,
  ) => string | number | boolean | Date | null;
  /** How the XLSX writer should format the cell. Defaults to "text". */
  exportFormat?: ExportCellFormat;
  /** Column width in characters for the XLSX sheet. Defaults by format. */
  exportWidth?: number;
};

/** Drives the number format and alignment of an XLSX cell. */
export type ExportCellFormat =
  | "text"
  | "number"
  | "money"
  | "date"
  | "datetime"
  | "boolean";
