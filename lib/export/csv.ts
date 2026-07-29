// ---------------------------------------------------------------------------
// RFC 4180 CSV, with the two things that actually break real-world exports:
//
//   1. A UTF-8 BOM. Excel on Windows opens a BOM-less UTF-8 file as mojibake,
//      and every product label in this app can be Arabic. Non-negotiable.
//   2. Formula-injection guarding. A cell is untrusted content — a supplier
//      named `=cmd|'/c calc'!A1` becomes an executable formula the moment the
//      file is opened, so a leading =/+/-/@/tab/CR is neutralized with a
//      leading apostrophe (Excel's own "this is text" escape).
//
// Pure and dependency-free, which is also what makes it directly testable.
// ---------------------------------------------------------------------------

import type { Column, ExportCellFormat } from "@/components/data-table/types";
import type { ExportCellValue, ExportContext } from "./types";
import { exportableColumns } from "./types";

/** The byte-order mark Excel needs to read the file as UTF-8. */
export const CSV_BOM = "﻿";

/** RFC 4180 says CRLF between records; Excel and LibreOffice both want it. */
const EOL = "\r\n";

const NEEDS_QUOTING = /[",\r\n]/;
const FORMULA_LEAD = /^[=+\-@\t\r]/;

function pad(value: number, width = 2): string {
  return String(value).padStart(width, "0");
}

/**
 * A Date as a spreadsheet-parseable local-time string. Deliberately not
 * `toISOString()`: that shifts to UTC, and a movement recorded at 01:00 Tripoli
 * time would export as the previous day.
 */
export function formatCsvDate(value: Date, withTime: boolean): string {
  const date = `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  if (!withTime) return date;
  return `${date} ${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
}

/** A cell value as its unquoted textual form. */
export function csvText(
  value: ExportCellValue,
  format: ExportCellFormat = "text",
): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return formatCsvDate(value, format !== "date");
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") {
    // A plain decimal string: no grouping separators and no exponent, both of
    // which stop a spreadsheet parsing the cell as a number.
    return Number.isFinite(value) ? String(value) : "";
  }
  return value;
}

/** One field, escaped and quoted per RFC 4180 and de-fanged against formulas. */
export function csvField(
  value: ExportCellValue,
  format: ExportCellFormat = "text",
): string {
  let text = csvText(value, format);
  if (text === "") return "";

  // Only textual cells can carry a formula: a number is emitted bare, and "-5"
  // is arithmetic to no spreadsheet.
  if (typeof value === "string" && FORMULA_LEAD.test(text)) text = `'${text}`;

  if (!NEEDS_QUOTING.test(text)) return text;
  return `"${text.replaceAll('"', '""')}"`;
}

export function csvLine(fields: readonly string[]): string {
  return fields.join(",");
}

/**
 * The header line, BOM included — it is the first thing written, so it is where
 * the BOM belongs.
 */
export function csvHeaderLine<Row>(
  columns: Column<Row>[],
  ctx: ExportContext,
): string {
  const cols = exportableColumns(columns);
  return (
    CSV_BOM + csvLine(cols.map((column) => csvField(column.header[ctx.locale]))) + EOL
  );
}

/** One record. Kept row-at-a-time so the endpoint can stream as it reads. */
export function csvRowLine<Row>(
  columns: Column<Row>[],
  row: Row,
  ctx: ExportContext,
): string {
  const cols = exportableColumns(columns);
  return (
    csvLine(
      cols.map((column) =>
        csvField(column.exportValue!(row, ctx), column.exportFormat),
      ),
    ) + EOL
  );
}

/**
 * The whole file as one string. Used by the tests and anywhere the row set is
 * already in memory; the endpoint streams `csvHeaderLine` + `csvRowLine`.
 */
export function toCsv<Row>(
  columns: Column<Row>[],
  rows: readonly Row[],
  ctx: ExportContext,
): string {
  let out = csvHeaderLine(columns, ctx);
  for (const row of rows) out += csvRowLine(columns, row, ctx);
  return out;
}
