import { describe, expect, it } from "vitest";
import { matchColumns, type MatchableField } from "@/lib/import/match";

// ---------------------------------------------------------------------------
// Header matching (spec §6).
//
// Unlike relation matching (D50), this one is allowed to guess, because every
// guess is PROPOSED: it appears in a dropdown on screen 3 with the user's own
// header beside it and three sample values underneath. A wrong guess costs one
// click. That is a different risk from silently merging two brands.
// ---------------------------------------------------------------------------

const FIELDS: MatchableField[] = [
  {
    key: "ref",
    header: { en: "Code", ar: "الرمز" },
    aliases: ["ref", "sku", "item code", "كود"],
  },
  {
    key: "label",
    header: { en: "Name (Arabic)", ar: "الاسم" },
    aliases: ["name", "description", "الوصف", "اسم الصنف"],
  },
  {
    key: "alternativeNumber",
    header: { en: "Alternative number", ar: "الرقم البديل" },
    aliases: ["part no", "part number", "pn", "رقم القطعة"],
  },
  {
    key: "manufacturerName",
    header: { en: "Manufacturer", ar: "الشركة" },
    aliases: ["brand", "make", "الصانع", "الماركة"],
  },
  {
    key: "sellPrice",
    header: { en: "Wholesale price", ar: "سعر الجملة" },
    aliases: ["wholesale", "price", "سعر البيع"],
  },
];

/** The field a column landed on, or null. */
function mapping(headers: string[]): (string | null)[] {
  return matchColumns(headers, FIELDS).map((m) => m.fieldKey);
}

describe("matchColumns", () => {
  it("matches an English header to its field", () => {
    expect(mapping(["Manufacturer"])).toEqual(["manufacturerName"]);
  });

  it("matches an Arabic header to its field", () => {
    expect(mapping(["الشركة"])).toEqual(["manufacturerName"]);
  });

  it("matches an alias in either language", () => {
    expect(mapping(["Brand"])).toEqual(["manufacturerName"]);
    expect(mapping(["الماركة"])).toEqual(["manufacturerName"]);
  });

  it("ignores case and surrounding whitespace", () => {
    expect(mapping(["  PART NO  "])).toEqual(["alternativeNumber"]);
  });

  it("matches an Arabic header needing orthographic normalisation", () => {
    // "الشركه" for "الشركة" — the ta-marbuta spelling everyone types.
    expect(mapping(["الشركه"])).toEqual(["manufacturerName"]);
  });

  it("maps a realistic Arabic sheet", () => {
    expect(mapping(["رقم القطعة", "الاسم", "الشركة", "سعر الجملة"])).toEqual([
      "alternativeNumber",
      "label",
      "manufacturerName",
      "sellPrice",
    ]);
  });

  it("leaves an unrecognised header unmapped rather than guessing wildly", () => {
    expect(mapping(["الكمية"])).toEqual([null]);
  });

  // --- confidence ---------------------------------------------------------

  it("reports an exact match as exact", () => {
    expect(matchColumns(["Manufacturer"], FIELDS)[0].confidence).toBe("exact");
  });

  it("proposes a near-miss as a guess", () => {
    // One transposed letter. Worth offering, not worth applying silently.
    expect(matchColumns(["Manufactrer"], FIELDS)[0]).toMatchObject({
      fieldKey: "manufacturerName",
      confidence: "guess",
    });
  });

  it("does not guess on short headers, where one letter is half the word", () => {
    expect(mapping(["pm"])).toEqual([null]);
  });

  it("reports an unmatched column as none", () => {
    expect(matchColumns(["الكمية"], FIELDS)[0].confidence).toBe("none");
  });

  // --- claiming -----------------------------------------------------------

  it("gives a field to only one column", () => {
    // A file with the part number in two columns must not map both, or the
    // second silently overwrites the first.
    expect(mapping(["Part no", "Part number"])).toEqual(["alternativeNumber", null]);
  });

  it("lets an exact match take a field from a column that only guessed at it", () => {
    // Column order must not decide this: the typo comes first and would win a
    // naive left-to-right pass.
    expect(mapping(["Manufactrer", "Manufacturer"])).toEqual([null, "manufacturerName"]);
  });

  // --- reserved -----------------------------------------------------------

  it("ignores the Error column, so a problem-rows file re-imports as-is", () => {
    // The whole round trip in D44 depends on this one line.
    expect(mapping(["Code", "Error"])).toEqual(["ref", null]);
  });

  it("ignores the Arabic Error column", () => {
    expect(mapping(["الرمز", "الخطأ"])).toEqual(["ref", null]);
  });

  it("ignores a Row number column", () => {
    expect(mapping(["Row", "Code"])).toEqual([null, "ref"]);
  });

  // --- shape --------------------------------------------------------------

  it("returns one result per column, including blank headers", () => {
    const matched = matchColumns(["Code", "", "Manufacturer"], FIELDS);
    expect(matched).toHaveLength(3);
    expect(matched[1]).toMatchObject({ column: 1, fieldKey: null });
  });
});
