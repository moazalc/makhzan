import { describe, expect, it } from "vitest";
import { chooseSheet, detectHeaderRow } from "@/lib/import/header";
import type { Sheet } from "@/lib/import/parse";
import type { CellValue } from "@/lib/import/coerce";

// ---------------------------------------------------------------------------
// Finding the header (spec §4.3, §4.4).
//
// Both of these are GUESSES, and both are shown to the user on the very next
// screen with an override beside them. They need to be usually right, not
// always right — which is the only reason a heuristic is acceptable here.
// ---------------------------------------------------------------------------

const ALIASES = new Set(["ref", "label", "price", "الاسم", "الشركة", "سعر البيع"]);

const grid = (rows: string[][]): CellValue[][] => rows;

describe("detectHeaderRow", () => {
  it("finds a header that is already the first row", () => {
    const rows = grid([
      ["ref", "label", "price"],
      ["P1", "Brake pad", "10"],
      ["P2", "Disc", "20"],
    ]);
    expect(detectHeaderRow(rows, ALIASES)).toBe(0);
  });

  it("skips a title row above the header", () => {
    const rows = grid([
      ["قائمة الأصناف", "", ""],
      ["", "", ""],
      ["ref", "label", "price"],
      ["P1", "Brake pad", "10"],
    ]);
    expect(detectHeaderRow(rows, ALIASES)).toBe(2);
  });

  it("skips a title, a shop name and a blank spacer", () => {
    // What a real file looks like. Nobody starts a spreadsheet at A1.
    const rows = grid([
      ["مؤسسة النور لقطع الغيار", "", ""],
      ["كشف الأصناف 2026", "", ""],
      ["", "", ""],
      ["الاسم", "الشركة", "سعر البيع"],
      ["فلتر زيت", "بوش", "45"],
    ]);
    expect(detectHeaderRow(rows, ALIASES)).toBe(3);
  });

  it("prefers a row of words over a row of numbers", () => {
    // A header is text. Without the numeric penalty, a wide row of figures
    // outscores the real header on cell count alone.
    const rows = grid([
      ["1", "2", "3"],
      ["ref", "label", "price"],
      ["P1", "Brake pad", "10"],
    ]);
    expect(detectHeaderRow(rows, ALIASES)).toBe(1);
  });

  it("prefers a row whose cells are recognised column names", () => {
    const rows = grid([
      ["a long descriptive note", "spanning", "several", "cells"],
      ["ref", "label", "price", ""],
      ["P1", "Brake pad", "10", ""],
    ]);
    expect(detectHeaderRow(rows, ALIASES)).toBe(1);
  });

  it("falls back to the first row when nothing looks like a header", () => {
    const rows = grid([
      ["P1", "Brake pad", "10"],
      ["P2", "Disc", "20"],
    ]);
    expect(detectHeaderRow(rows, ALIASES)).toBe(0);
  });

  it("does not scan past the first 20 rows", () => {
    // A perfect header buried at row 40 is not a header, it is a second table.
    // Chasing it would silently discard everything above it.
    const rows = grid([
      ...Array.from({ length: 40 }, (_, i) => [`P${i}`, "Brake pad", "10"]),
      ["ref", "label", "price"],
    ]);
    expect(detectHeaderRow(rows, ALIASES)).toBeLessThan(20);
  });

  it("handles an empty sheet without crashing", () => {
    expect(detectHeaderRow([], ALIASES)).toBe(0);
  });
});

describe("chooseSheet", () => {
  const sheet = (name: string, rowCount: number): Sheet => ({
    name,
    rows: Array.from({ length: rowCount }, () => ["x"]),
  });

  it("picks the only sheet there is", () => {
    expect(chooseSheet([sheet("Sheet1", 10)])).toBe(0);
  });

  it("picks the fullest sheet, not the first", () => {
    // "Sheet1" is very often a cover page, and the catalogue is behind it.
    const sheets = [sheet("Sheet1", 2), sheet("Products", 300), sheet("Notes", 5)];
    expect(chooseSheet(sheets)).toBe(1);
  });

  it("ignores blank rows when measuring fullness", () => {
    const padded: Sheet = { name: "Padded", rows: Array.from({ length: 500 }, () => ["", ""]) };
    expect(chooseSheet([padded, sheet("Real", 20)])).toBe(1);
  });

  it("keeps the first sheet when every sheet is empty", () => {
    expect(chooseSheet([sheet("A", 0), sheet("B", 0)])).toBe(0);
  });
});
