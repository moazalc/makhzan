import type { Locale } from "@/lib/i18n/config";
import type { CellValue } from "./coerce";
import { normalizeName, toText } from "./coerce";

// ---------------------------------------------------------------------------
// Their headers → our fields (spec §6).
//
// This is allowed to guess, which relation matching (D50) is not. The
// difference is that every result here is PROPOSED: it lands in a dropdown on
// screen 3, beside the user's own header and three sample values from their
// file. A wrong guess costs one click. Silently merging two manufacturers costs
// a brand list nobody can untangle.
// ---------------------------------------------------------------------------

export type MatchableField = {
  key: string;
  header: Record<Locale, string>;
  /** Everything this column has ever been called, in both languages. */
  aliases: string[];
};

export type Confidence = "exact" | "guess" | "none";

export type ColumnMatch = {
  /** Zero-based position in the header row. */
  column: number;
  /** The header as the user wrote it, for display. */
  header: string;
  fieldKey: string | null;
  confidence: Confidence;
};

/**
 * Headers that mean something to US and nothing to the file's author.
 *
 * `Error` is the one that matters: the problem-rows download (D44) is the
 * user's own file plus an error column, and ignoring that column here is the
 * single line that makes it re-importable without a trip through the mapping
 * screen.
 */
const RESERVED = new Set(["error", "الخطا", "row", "الصف", "#"].map(normalizeName));

/** Below this a one-letter difference is a different word, not a typo. */
const MIN_FUZZY_LENGTH = 5;
const MAX_DISTANCE = 2;

/** Levenshtein, bailing out as soon as the row's best exceeds the budget. */
function distance(a: string, b: string, budget: number): number {
  if (Math.abs(a.length - b.length) > budget) return budget + 1;

  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let rowBest = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
      current.push(value);
      if (value < rowBest) rowBest = value;
    }
    if (rowBest > budget) return budget + 1;
    previous = current;
  }
  return previous[b.length];
}

/** Every name a field answers to, normalised. */
function namesOf(field: MatchableField): string[] {
  return [field.header.en, field.header.ar, ...field.aliases].map(normalizeName);
}

type Candidate = { column: number; fieldKey: string; confidence: Confidence; rank: number };

/**
 * Match each column to at most one field, and each field to at most one column.
 *
 * Assignment is by strength, not by column order — an exact match in column 7
 * must be able to take a field away from a typo in column 1, or a file that
 * repeats a column silently loses the good one.
 */
export function matchColumns(
  headers: CellValue[],
  fields: MatchableField[],
): ColumnMatch[] {
  const names = new Map(fields.map((field) => [field.key, namesOf(field)]));
  const candidates: Candidate[] = [];

  const raw = headers.map((cell) => {
    const parsed = toText(cell);
    return parsed.ok && parsed.value !== undefined ? parsed.value : "";
  });

  raw.forEach((header, column) => {
    const needle = normalizeName(header);
    if (needle === "" || RESERVED.has(needle)) return;

    for (const field of fields) {
      const candidateNames = names.get(field.key)!;
      if (candidateNames.includes(needle)) {
        candidates.push({ column, fieldKey: field.key, confidence: "exact", rank: 0 });
        continue;
      }
      if (needle.length < MIN_FUZZY_LENGTH) continue;
      let best = MAX_DISTANCE + 1;
      for (const name of candidateNames) {
        if (name.length < MIN_FUZZY_LENGTH) continue;
        best = Math.min(best, distance(needle, name, MAX_DISTANCE));
      }
      if (best <= MAX_DISTANCE) {
        candidates.push({ column, fieldKey: field.key, confidence: "guess", rank: best });
      }
    }
  });

  // Exact before guess; closer guess before looser; then leftmost column, so
  // the outcome does not depend on field declaration order.
  candidates.sort((a, b) => {
    if (a.confidence !== b.confidence) return a.confidence === "exact" ? -1 : 1;
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.column - b.column;
  });

  const byColumn = new Map<number, Candidate>();
  const claimed = new Set<string>();
  for (const candidate of candidates) {
    if (byColumn.has(candidate.column) || claimed.has(candidate.fieldKey)) continue;
    byColumn.set(candidate.column, candidate);
    claimed.add(candidate.fieldKey);
  }

  return raw.map((header, column) => {
    const match = byColumn.get(column);
    return {
      column,
      header,
      fieldKey: match?.fieldKey ?? null,
      confidence: match?.confidence ?? "none",
    };
  });
}
