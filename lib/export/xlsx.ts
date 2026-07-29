import "server-only";
import { PassThrough, Readable } from "node:stream";
import ExcelJS from "exceljs";
import type { Column, ExportCellFormat } from "@/components/data-table/types";
import type { ExportCellValue, ExportContext } from "./types";
import { exportableColumns } from "./types";

// ---------------------------------------------------------------------------
// XLSX via exceljs's STREAMING workbook writer (spec §5.2).
//
// The in-memory `Workbook` would buffer a 50k-row product export in full before
// a single byte reached the client; `WorkbookWriter` flushes each row as it is
// committed. `useSharedStrings` stays off for the same reason — the shared
// string table is by definition accumulated in memory, and it buys nothing on a
// file that is written once and never edited.
//
// The sheet is styled for reading, not for round-tripping: bold frozen header,
// per-format number formats, sensible widths, and an RTL worksheet view when
// the exporting user is on Arabic.
// ---------------------------------------------------------------------------

const NUM_FMT: Record<ExportCellFormat, string | undefined> = {
  text: undefined,
  number: "#,##0.###",
  money: "#,##0.00",
  date: "yyyy-mm-dd",
  datetime: "yyyy-mm-dd hh:mm",
  boolean: undefined,
};

const DEFAULT_WIDTH: Record<ExportCellFormat, number> = {
  text: 22,
  number: 14,
  money: 16,
  date: 13,
  datetime: 19,
  boolean: 10,
};

/** Numbers, dates and money align to the end of the cell; text to the start. */
function alignmentFor(format: ExportCellFormat): "left" | "right" {
  return format === "text" || format === "boolean" ? "left" : "right";
}

function cellValue(value: ExportCellValue): ExportCellValue {
  // exceljs writes `null` as an empty cell, which is what an absent value is.
  if (value === undefined) return null;
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  return value;
}

export type XlsxOptions<Row> = {
  columns: Column<Row>[];
  rows: AsyncIterable<Row>;
  ctx: ExportContext;
  /** Worksheet tab name — the localized resource title. */
  sheetName: string;
  /** Called if the producer fails after the response headers were sent. */
  onError?: (error: unknown) => void;
};

/**
 * A web `ReadableStream` of the workbook's bytes, ready to hand to `Response`.
 * The producer runs detached: it writes into a `PassThrough` that the returned
 * web stream drains, so Node's own backpressure keeps memory flat.
 */
export function toXlsxStream<Row>({
  columns,
  rows,
  ctx,
  sheetName,
  onError,
}: XlsxOptions<Row>): ReadableStream<Uint8Array> {
  const cols = exportableColumns(columns);
  const passThrough = new PassThrough();

  void (async () => {
    try {
      const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
        stream: passThrough,
        useStyles: true,
        useSharedStrings: false,
      });

      const sheet = workbook.addWorksheet(sheetName.slice(0, 31), {
        views: [
          {
            // Freeze the header so it survives scrolling through 50k rows.
            state: "frozen",
            ySplit: 1,
            rightToLeft: ctx.locale === "ar",
          },
        ],
      });

      // Widths and number formats only — no `header`, so exceljs does not emit
      // a header row of its own and the bold one below stays row 1.
      sheet.columns = cols.map((column) => {
        const format = column.exportFormat ?? "text";
        return {
          key: column.id,
          width: column.exportWidth ?? DEFAULT_WIDTH[format],
          style: {
            numFmt: NUM_FMT[format],
            alignment: { horizontal: alignmentFor(format), vertical: "middle" },
          },
        };
      });

      const header = sheet.addRow(cols.map((column) => column.header[ctx.locale]));
      header.font = { bold: true };
      header.alignment = { horizontal: ctx.locale === "ar" ? "right" : "left" };
      header.commit();

      for await (const row of rows) {
        sheet
          .addRow(cols.map((column) => cellValue(column.exportValue!(row, ctx))))
          .commit();
      }

      sheet.commit();
      await workbook.commit();
    } catch (error) {
      onError?.(error);
      // The client has already received a `200` and part of the file; the only
      // honest signal left is a broken stream, which yields a corrupt download
      // rather than a plausible-looking short one.
      passThrough.destroy(error instanceof Error ? error : new Error(String(error)));
    }
  })();

  return Readable.toWeb(passThrough) as ReadableStream<Uint8Array>;
}
