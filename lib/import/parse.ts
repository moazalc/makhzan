import ExcelJS from "exceljs";
import type { CellValue } from "./coerce";

// ---------------------------------------------------------------------------
// Reading the file (spec §4).
//
// One job: bytes in, a grid out. No knowledge of products, fields or mapping —
// which is what lets the same reader serve every resource in the registry.
//
// Two things here are load-bearing and neither is obvious:
//
//   1. Encoding is SNIFFED, not assumed. Getting it wrong raises no error; it
//      writes a catalogue of mojibake that the user discovers weeks later, one
//      product at a time.
//   2. Row numbers are PRESERVED. Blank rows are kept in place, because the
//      review screen tells the user "row 47 has a problem" and they go and open
//      row 47. A reader that quietly drops blanks makes every number after the
//      first gap a lie.
// ---------------------------------------------------------------------------

export type Sheet = {
  name: string;
  /** Row-major, blank rows preserved, every row padded to the sheet's width. */
  rows: CellValue[][];
};

// --- encoding ---------------------------------------------------------------

/**
 * Decode a text file whose encoding nobody wrote down.
 *
 * In order: an explicit BOM, then strict UTF-8, then Windows-1256. The middle
 * step is the one doing the work — a strict decode REJECTS Windows-1256 Arabic,
 * because those bytes (0xC7, 0xE3, 0xDF…) do not form valid UTF-8 sequences.
 * The reverse mistake is what a naive `TextDecoder` makes silently.
 *
 * ASCII is valid UTF-8 and identical in Windows-1256, so a plain English file
 * takes the fast path and is unaffected either way.
 */
export function decodeText(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Not UTF-8. In this part of the world that means Windows-1256, which is
    // what Excel on an Arabic Windows install writes and never announces.
    return new TextDecoder("windows-1256").decode(bytes);
  }
}

// --- delimiter --------------------------------------------------------------

const DELIMITERS = [",", ";", "\t"] as const;

/**
 * Which character separates the fields. Counted OUTSIDE quotes over the first
 * few lines, because a single quoted field full of commas would otherwise
 * outvote the real separator.
 *
 * Semicolons are not exotic: Excel writes them in every locale where the comma
 * is the decimal point, and such a file read as comma-separated is one column
 * wide and fails on every row.
 */
export function detectDelimiter(text: string, sampleLines = 10): string {
  const counts = new Map<string, number>(DELIMITERS.map((d) => [d, 0]));
  let inQuotes = false;
  let lines = 0;

  for (let i = 0; i < text.length && lines < sampleLines; i++) {
    const char = text[i];
    if (char === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;
    if (char === "\n") {
      lines++;
      continue;
    }
    const seen = counts.get(char);
    if (seen !== undefined) counts.set(char, seen + 1);
  }

  let best = ",";
  let bestCount = 0;
  for (const delimiter of DELIMITERS) {
    const count = counts.get(delimiter)!;
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

// --- CSV --------------------------------------------------------------------

/** RFC 4180: doubled quotes escape, and a newline inside quotes is data. */
function splitRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (inQuotes) {
      if (char !== '"') {
        field += char;
      } else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        inQuotes = false;
      }
      continue;
    }

    if (char === '"') inQuotes = true;
    else if (char === delimiter) endField();
    else if (char === "\n") endRow();
    else if (char === "\r") {
      // A lone CR is a line ending too; a CRLF is handled by its LF.
      if (text[i + 1] !== "\n") endRow();
    } else field += char;
  }
  endRow();

  // A file ending in a newline produces one phantom row. A blank row in the
  // MIDDLE is real and stays — see the row-numbering note at the top.
  const last = rows[rows.length - 1];
  if (rows.length > 1 && last.length === 1 && last[0] === "") rows.pop();

  return rows;
}

export function parseCsv(bytes: Uint8Array, name = "CSV"): Sheet {
  const text = decodeText(bytes);
  const rows = splitRows(text, detectDelimiter(text));
  return { name, rows: padRows(rows.map((row) => row.map((cell) => cell.trim()))) };
}

/**
 * Every row as wide as the widest, so a mapping can index by column position
 * without checking bounds on each cell. A wholly blank row is left narrow: it
 * carries no values, and padding it would make it indistinguishable from a row
 * of empty strings that the user actually left there.
 */
function padRows(rows: CellValue[][]): CellValue[][] {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  return rows.map((row) => {
    if (row.every((cell) => cell === "" || cell === null || cell === undefined)) return row;
    return row.length === width
      ? row
      : [...row, ...Array.from({ length: width - row.length }, () => "" as CellValue)];
  });
}

// --- XLSX -------------------------------------------------------------------

/**
 * An exceljs cell value, flattened to something the coercion layer understands.
 * A formula is read by its CACHED RESULT — the number the person saw on screen —
 * never by re-evaluating it, which we could not do anyway.
 */
function cellValue(raw: ExcelJS.CellValue): CellValue {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean") {
    return raw;
  }
  if (raw instanceof Date) return raw;
  if (typeof raw === "object") {
    if ("result" in raw) return cellValue(raw.result as ExcelJS.CellValue);
    if ("richText" in raw) return raw.richText.map((part) => part.text).join("");
    if ("text" in raw) return String(raw.text);
    if ("error" in raw) return "";
  }
  return "";
}

async function parseXlsx(bytes: Uint8Array): Promise<Sheet[]> {
  const workbook = new ExcelJS.Workbook();
  // exceljs wants a Node Buffer or ArrayBuffer; a subarray view would be read
  // from the wrong offset.
  await workbook.xlsx.load(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  );

  return workbook.worksheets.map((worksheet) => {
    const width = worksheet.columnCount;
    const rows: CellValue[][] = [];

    for (let r = 1; r <= worksheet.rowCount; r++) {
      const row: CellValue[] = [];
      for (let c = 1; c <= width; c++) {
        const cell = worksheet.getRow(r).getCell(c);
        // A merged cell reads as its master's value in every position it spans,
        // which is what a person looking at the sheet sees.
        row.push(cellValue(cell.isMerged && cell.master ? cell.master.value : cell.value));
      }
      rows.push(row);
    }

    return { name: worksheet.name, rows };
  });
}

// --- entry point ------------------------------------------------------------

const XLSX_EXTENSIONS = [".xlsx", ".xlsm"];

/**
 * Read an uploaded file into sheets. Dispatches on the file name, falling back
 * to the ZIP magic number that every XLSX starts with — a file named `.csv`
 * that is really a workbook is a thing users do.
 */
export async function readWorkbook(
  bytes: Uint8Array,
  fileName: string,
): Promise<Sheet[]> {
  const lower = fileName.toLowerCase();
  const looksXlsx =
    XLSX_EXTENSIONS.some((extension) => lower.endsWith(extension)) ||
    (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b);

  if (looksXlsx) return parseXlsx(bytes);
  return [parseCsv(bytes, fileName)];
}
