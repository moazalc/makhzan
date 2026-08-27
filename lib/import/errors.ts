import ExcelJS from "exceljs";
import type { Locale } from "@/lib/i18n/config";
import type { CellValue } from "./coerce";
import type { ImportField } from "./fields";
import type { ImportPlan, PlannedRow, RowError } from "./plan";

// ---------------------------------------------------------------------------
// The problem-rows file (D44).
//
// Errors do not block an import. The good rows commit and the failures come
// back as a file the user opens in Excel — where they are already fluent —
// fixes, and drops straight back on the upload screen. The round trip is one
// click each way.
//
// Two properties make that loop actually close, and both are load-bearing:
//
//   THEIR HEADERS, VERBATIM. Not our field names, not a translation. The file
//   that comes back is the file that went in, so re-uploading it matches the
//   same columns to the same fields and the mapping screen has nothing left to
//   ask.
//
//   THE `Error` COLUMN IS RESERVED. match.ts ignores `Error`/`الخطأ` by name,
//   which is the single line that makes the returned file re-importable AS-IS
//   rather than after deleting a column.
//
// XLSX rather than CSV, even when the upload was a CSV: a CSV round trip re-
// opens the encoding question this feature spent a module closing (§4.2), and
// handing an Arabic shop a file that reads as mojibake in their Excel would
// undo the fix in the same breath as the errors it is meant to report.
// ---------------------------------------------------------------------------

const ERROR_HEADER: Record<Locale, string> = { en: "Error", ar: "الخطأ" };
const ROW_HEADER: Record<Locale, string> = { en: "Row", ar: "الصف" };

/** How the UI turns a `{ field, code }` into a sentence. */
export type ErrorText = (error: RowError) => string;

type FailedRow = Extract<PlannedRow, { status: "failed" }>;

export function failedRows(plan: ImportPlan): FailedRow[] {
  return plan.rows.filter((row): row is FailedRow => row.status === "failed");
}

/**
 * Render one row's problems as a single cell.
 *
 * Every one of them, joined, rather than the first: a row with a bad price AND
 * a missing name would otherwise take two round trips to fix, and the second
 * one is the trip where people give up.
 */
export function describeRow(errors: RowError[], text: ErrorText): string {
  return [...new Set(errors.map(text))].join(" · ");
}

export type ProblemFileArgs = {
  plan: ImportPlan;
  /** The user's own header row, echoed back unchanged. */
  headers: CellValue[];
  locale: Locale;
  text: ErrorText;
  sheetName: string;
};

export async function buildProblemFile(args: ProblemFileArgs): Promise<Uint8Array> {
  const { locale } = args;
  const rtl = locale === "ar";
  const rows = failedRows(args.plan);

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(args.sheetName.slice(0, 31) || "Errors", {
    views: [{ state: "frozen", ySplit: 1, rightToLeft: rtl }],
  });

  // The `Row` column is the reason someone can act on this file at all: it says
  // which line of THEIR original to look at. It is reserved in match.ts for the
  // same reason `Error` is, so leaving it in costs the return trip nothing.
  const headerCells = [
    ROW_HEADER[locale],
    ...args.headers.map((cell) => (cell === null || cell === undefined ? "" : String(cell))),
    ERROR_HEADER[locale],
  ];

  const header = sheet.addRow(headerCells);
  header.font = { bold: true };
  header.commit();

  const width = args.headers.length;
  for (const row of rows) {
    const cells: (string | number | boolean | Date | null)[] = [row.n];
    for (let column = 0; column < width; column++) {
      const cell = row.raw[column];
      cells.push(cell === undefined ? null : cell);
    }
    cells.push(describeRow(row.errors, args.text));
    sheet.addRow(cells).commit();
  }

  sheet.columns.forEach((column, index) => {
    // The row number is narrow, the error is wide, the user's own columns get
    // the width the template gives a text column.
    column.width = index === 0 ? 8 : index === width + 1 ? 60 : 22;
    column.alignment = { horizontal: rtl ? "right" : "left", vertical: "middle" };
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer as ArrayBuffer);
}

/**
 * Build an `ErrorText` from a dictionary of codes and the field registry.
 *
 * The column name comes first because that is what the user scans for — "Price:
 * enter a valid number" sends them to a cell, "Enter a valid number" sends them
 * to the row and no further. Whole-row problems (a duplicate inside the file)
 * carry no useful field, and get the message alone.
 */
export function errorText(
  fields: ImportField[],
  locale: Locale,
  messages: Record<string, string>,
  fallback: string,
): ErrorText {
  const headers = new Map(fields.map((field) => [field.key, field.header[locale]]));
  return (error) => {
    const message = messages[error.code] ?? fallback.replace("{code}", error.code);
    const header = headers.get(error.field);
    return header ? `${header}: ${message}` : message;
  };
}
