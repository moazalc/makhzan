import type { CellValue } from "./coerce";
import { normalizeName, toNumber } from "./coerce";
import type { Sheet } from "./parse";

// ---------------------------------------------------------------------------
// Which sheet, and which row are the column names (spec §4.3, §4.4).
//
// Both are heuristics, and that is only acceptable because both are shown to
// the user on the very next screen with an override sitting beside them. A
// wrong guess costs one dropdown; not guessing at all costs every user two
// questions they should never have been asked.
// ---------------------------------------------------------------------------

/** Beyond this a "header" is a second table, not this table's header. */
const SCAN_ROWS = 20;

function isBlank(cell: CellValue): boolean {
  return cell === null || cell === undefined || String(cell).trim() === "";
}

function filled(row: CellValue[]): CellValue[] {
  return row.filter((cell) => !isBlank(cell));
}

/**
 * How much this row looks like a row of column names.
 *
 *   + one point per filled cell            a header spans the table
 *   + five points per recognised name      the strongest signal available
 *   - two points per numeric cell          a header is words, not figures
 *   + two points if the row below is full  headers have data under them
 *
 * The numeric penalty is what stops a wide row of prices — which beats the real
 * header on cell count alone — from being chosen.
 */
function score(rows: CellValue[][], index: number, aliases: Set<string>): number {
  const cells = filled(rows[index]);
  if (cells.length === 0) return -Infinity;

  let points = cells.length;
  for (const cell of cells) {
    const text = String(cell).trim();
    if (aliases.has(normalizeName(text))) points += 5;
    const numeric = toNumber(text);
    if (numeric.ok && numeric.value !== undefined) points -= 2;
  }

  const below = rows[index + 1];
  if (below && filled(below).length >= cells.length) points += 2;

  return points;
}

/**
 * The row holding the column names, zero-based.
 *
 * Falls back to row 0, which is right for a file with no header at all: the
 * mapping screen then shows the user their first product as the header, which
 * is obvious on sight and one dropdown to correct.
 */
export function detectHeaderRow(rows: CellValue[][], aliases: Set<string>): number {
  const limit = Math.min(rows.length, SCAN_ROWS);
  let best = 0;
  let bestScore = -Infinity;

  for (let index = 0; index < limit; index++) {
    const points = score(rows, index, aliases);
    if (points > bestScore) {
      best = index;
      bestScore = points;
    }
  }
  return best;
}

/**
 * Which sheet the catalogue is on: the one with the most rows carrying data.
 *
 * Not the first sheet. "Sheet1" is very often a cover page, a summary, or last
 * year's prices, and the thing the user wants is behind it. Ties keep the
 * earlier sheet.
 */
export function chooseSheet(sheets: Sheet[]): number {
  let best = 0;
  let bestCount = -1;

  sheets.forEach((sheet, index) => {
    const count = sheet.rows.filter((row) => filled(row).length > 0).length;
    if (count > bestCount) {
      best = index;
      bestCount = count;
    }
  });
  return best;
}
