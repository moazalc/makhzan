import "server-only";
import { readFile } from "node:fs/promises";
import { absolute } from "@/lib/storage";
import { enforce } from "@/lib/rbac/enforce";
import type { CellValue } from "./coerce";
import {
  aliasIndex,
  matchable,
  visibleFields,
  type ImportField,
  type ImportResource,
} from "./fields";
import { chooseSheet, detectHeaderRow } from "./header";
import { matchColumns, type ColumnMatch } from "./match";
import { readWorkbook, type Sheet } from "./parse";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import type { PermissionKey } from "@/lib/rbac/permissions";

// ---------------------------------------------------------------------------
// The wizard's reader (spec D48).
//
// There is no draft table and no server-side wizard state. The file is stored
// once and every step comes back here, re-reads it, and re-derives everything
// from the URL. Re-parsing 2,000 rows costs milliseconds and buys three things:
// no expiry logic, a browser back button that works, and — the one that
// matters — no way for the review screen to disagree with the commit, because
// both computed their rows from the same bytes a moment apart.
// ---------------------------------------------------------------------------

/** D47. Stated to the user at upload, never discovered at row 2,001. */
export const MAX_ROWS = 2000;

export class ImportFileError extends Error {
  constructor(
    /** A CODE the UI localises, per the app's error convention. */
    readonly code: "BAD_TOKEN" | "FILE_GONE" | "TOO_MANY_ROWS" | "NO_ROWS",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "ImportFileError";
  }
}

/**
 * The shape a stored import upload's path is allowed to have.
 *
 * This is a SECURITY CHECK, not a tidiness one. The path travels in the URL
 * between wizard steps, which makes it the one caller-controlled value that
 * reaches the file store — and `lib/storage`'s own guard only proves a path
 * stays inside the storage root, which every attachment in the app also does.
 * Pinning the namespace is what stops `?file=attachment/2026/01/<id>.pdf` from
 * rendering somebody's customs declaration as a table of spreadsheet rows.
 *
 * Everything in the pattern is written by `put()`: the namespace, the dated
 * folders, a v4 UUID, and an extension from the sniffed type.
 */
const TOKEN = /^import\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.(xlsx|csv)$/;

export function isImportToken(value: string | undefined | null): value is string {
  return typeof value === "string" && TOKEN.test(value);
}

export type SheetSummary = { index: number; name: string; rows: number };

export type ImportSession = {
  /** The storage path, echoed back so callers can put it in the next link. */
  token: string;
  fileName: string;
  sheets: SheetSummary[];
  sheetIndex: number;
  /** Zero-based index of the header row within the chosen sheet. */
  headerRow: number;
  headers: CellValue[];
  /** Data rows only — everything below the header, blanks preserved. */
  rows: CellValue[][];
  /** True when neither the sheet nor the header row needed asking (§11.2). */
  unambiguous: boolean;
};

export type OpenArgs = {
  resource: ImportResource;
  token: string;
  fileName: string;
  /** From the URL. Absent means "use the detected one". */
  sheet?: number;
  headerRow?: number;
};

/**
 * Read the stored upload and resolve which rows are data.
 *
 * Both permissions, on every step. The wizard's steps are all reads of a file
 * the user supplied, but the file is being read *as a catalogue about to become
 * products*, and the whole point of D52 is that this is a different amount of
 * trust from paging through the list.
 */
export async function openImport(args: OpenArgs): Promise<ImportSession> {
  await enforce("data:import");
  await enforce(args.resource.permission);

  if (!isImportToken(args.token)) throw new ImportFileError("BAD_TOKEN");

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await readFile(absolute(args.token)));
  } catch {
    // The 24-hour sweep, or a link someone kept overnight. Either way there is
    // nothing to read and "start again" is the whole of the advice.
    throw new ImportFileError("FILE_GONE");
  }

  const sheets = await readWorkbook(bytes, args.fileName);
  if (sheets.length === 0) throw new ImportFileError("NO_ROWS");

  return resolveSession({ ...args, sheets });
}

/**
 * The pure half of `openImport`: everything from the parsed sheets down.
 *
 * Separated so the sheet/header resolution — which is what decides whether
 * screen 2 appears at all — is testable without a filesystem.
 */
export function resolveSession(args: {
  resource: ImportResource;
  token: string;
  fileName: string;
  sheets: Sheet[];
  sheet?: number;
  headerRow?: number;
}): ImportSession {
  const { sheets } = args;

  const detectedSheet = chooseSheet(sheets);
  const sheetIndex =
    args.sheet !== undefined && args.sheet >= 0 && args.sheet < sheets.length
      ? args.sheet
      : detectedSheet;

  const sheet = sheets[sheetIndex];
  const aliases = aliasIndex(args.resource.fields);
  const detectedHeader = detectHeaderRow(sheet.rows, aliases);

  const headerRow =
    args.headerRow !== undefined &&
    args.headerRow >= 0 &&
    args.headerRow < sheet.rows.length
      ? args.headerRow
      : detectedHeader;

  const headers = sheet.rows[headerRow] ?? [];
  const rows = sheet.rows.slice(headerRow + 1);

  // Trailing blank rows are normal — Excel hands back a thousand of them from a
  // sheet somebody once scrolled to the bottom of — and counting them against
  // the cap would refuse a 300-row catalogue for having been saved carelessly.
  const lastLive = lastNonEmpty(rows);
  const trimmed = rows.slice(0, lastLive + 1);

  if (trimmed.length > MAX_ROWS) {
    throw new ImportFileError(
      "TOO_MANY_ROWS",
      `${trimmed.length} rows, above the limit of ${MAX_ROWS}`,
    );
  }
  if (trimmed.length === 0) throw new ImportFileError("NO_ROWS");

  return {
    token: args.token,
    fileName: args.fileName,
    sheets: sheets.map((each, index) => ({
      index,
      name: each.name,
      rows: each.rows.length,
    })),
    sheetIndex,
    headerRow,
    headers,
    rows: trimmed,
    // §11.2: the step is shown only when it has something to ask. One sheet
    // whose header is row 1 is the ordinary case and gets skipped silently.
    unambiguous: sheets.length === 1 && headerRow === 0,
  };
}

function lastNonEmpty(rows: CellValue[][]): number {
  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index];
    if (row.some((cell) => cell !== null && cell !== undefined && String(cell).trim() !== "")) {
      return index;
    }
  }
  return -1;
}

/** The fields this viewer may map (D59), resolved against the live session. */
export async function fieldsFor(resource: ImportResource): Promise<ImportField[]> {
  const user = await getCurrentUser();
  return visibleFields(resource, (permission: PermissionKey) => can(user, permission));
}

/**
 * The mapping screen's starting point: one proposal per column in the file.
 *
 * `match.ts` is given only the fields the viewer may map, so a user without
 * `stock:adjust` gets no proposal for a quantity column — which is the courtesy
 * half of D59. The commit re-checks regardless.
 */
export function proposeMapping(
  headers: CellValue[],
  fields: ImportField[],
): ColumnMatch[] {
  return matchColumns(headers, matchable(fields));
}

/**
 * The mapping, as it travels in the URL: one field key per column, empty for
 * ignore, comma-joined. `"ref,label,,barcode"`.
 *
 * A URL and not a hidden form field, because the review screen has to be
 * reachable by the back button with the user's mapping intact — which is the
 * whole of D48 applied to the one decision the user actually made.
 */
export function encodeMapping(mapping: (string | null)[]): string {
  return mapping.map((key) => key ?? "").join(",");
}

export function decodeMapping(
  encoded: string | undefined,
  columns: number,
  allowed: Set<string>,
): (string | null)[] {
  const parts = (encoded ?? "").split(",");
  const mapping: (string | null)[] = [];
  for (let column = 0; column < columns; column++) {
    const key = parts[column]?.trim();
    // An unknown key is dropped rather than rejected: it is what a hand-edited
    // URL produces, and also what a field removed from the registry between
    // one page load and the next produces. Both mean "ignore this column".
    mapping.push(key && allowed.has(key) ? key : null);
  }
  return mapping;
}

/** Up to `count` non-blank sample values from one column, for the map screen. */
export function samplesOf(
  rows: CellValue[][],
  column: number,
  count = 3,
): string[] {
  const out: string[] = [];
  for (const row of rows) {
    const cell = row[column];
    if (cell === null || cell === undefined) continue;
    const text = String(cell).trim();
    if (text === "") continue;
    out.push(text);
    if (out.length === count) break;
  }
  return out;
}
