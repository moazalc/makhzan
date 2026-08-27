import { describe, expect, it } from "vitest";
import type { CellValue } from "@/lib/import/coerce";
import type { Sheet } from "@/lib/import/parse";
import {
  decodeMapping,
  encodeMapping,
  isImportToken,
  MAX_ROWS,
  proposeMapping,
  resolveSession,
  samplesOf,
} from "@/lib/import/session";
import { productImportResource } from "@/modules/products/import";

// ---------------------------------------------------------------------------
// The wizard's reader (spec D48).
//
// There is no draft table: every step re-reads the file and re-derives its
// state from the URL. What is tested here is the derivation — which sheet,
// which row is the header, which columns count as data, and the round trip of
// the one decision the user makes that has to survive a page load.
// ---------------------------------------------------------------------------

const sheet = (name: string, rows: CellValue[][]): Sheet => ({ name, rows });

function open(sheets: Sheet[], args: { sheet?: number; headerRow?: number } = {}) {
  return resolveSession({
    resource: productImportResource,
    token: "import/2026/08/00000000-0000-4000-8000-000000000000.xlsx",
    fileName: "catalogue.xlsx",
    sheets,
    ...args,
  });
}

describe("resolveSession", () => {
  it("takes the header from row 1 and everything below it as data", () => {
    const session = open([
      sheet("Sheet1", [
        ["ref", "label"],
        ["P1", "فلتر"],
        ["P2", "طرمبة"],
      ]),
    ]);

    expect(session.headers).toEqual(["ref", "label"]);
    expect(session.rows).toHaveLength(2);
    expect(session.unambiguous).toBe(true);
  });

  it("is ambiguous when the header is not the first row", () => {
    const session = open([
      sheet("Sheet1", [
        ["قائمة الأصناف", ""],
        ["", ""],
        ["ref", "label"],
        ["P1", "فلتر"],
      ]),
    ]);

    expect(session.headerRow).toBe(2);
    expect(session.rows).toEqual([["P1", "فلتر"]]);
    // §11.2: the step exists to ask this, so it must not be skipped.
    expect(session.unambiguous).toBe(false);
  });

  it("is ambiguous when there is more than one sheet, even at row 1", () => {
    const session = open([
      sheet("Cover", [["Acme Parts"]]),
      sheet("Data", [
        ["ref", "label"],
        ["P1", "فلتر"],
      ]),
    ]);

    // §4.3: the fullest sheet, not the first — Sheet1 is often a cover page.
    expect(session.sheetIndex).toBe(1);
    expect(session.unambiguous).toBe(false);
  });

  it("lets the URL override both guesses", () => {
    const sheets = [
      sheet("A", [
        ["ref", "label"],
        ["P1", "فلتر"],
        ["P2", "طرمبة"],
      ]),
      sheet("B", [
        ["junk"],
        ["ref", "label"],
        ["P9", "سير"],
      ]),
    ];

    const session = open(sheets, { sheet: 1, headerRow: 1 });
    expect(session.sheetIndex).toBe(1);
    expect(session.headers).toEqual(["ref", "label"]);
    expect(session.rows).toEqual([["P9", "سير"]]);
  });

  it("ignores an override that points outside the file", () => {
    const sheets = [
      sheet("A", [
        ["ref"],
        ["P1"],
      ]),
    ];
    // A hand-edited URL, or a link kept after the file was replaced. Falling
    // back to the detected answer beats a crash on a wizard step.
    expect(open(sheets, { sheet: 9, headerRow: 99 }).sheetIndex).toBe(0);
  });

  it("does not count trailing blank rows against the cap", () => {
    // Excel hands back a thousand blank rows from a sheet somebody once
    // scrolled to the bottom of. Refusing a 3-row catalogue for that would be
    // a limit nobody could act on.
    const rows: CellValue[][] = [["ref"], ["P1"], ["P2"]];
    for (let i = 0; i < MAX_ROWS + 50; i++) rows.push(["", ""]);

    const session = open([sheet("Sheet1", rows)]);
    expect(session.rows).toEqual([["P1"], ["P2"]]);
  });

  it("refuses a file over the row cap (D47)", () => {
    const rows: CellValue[][] = [["ref"]];
    for (let i = 0; i < MAX_ROWS + 1; i++) rows.push([`P${i}`]);

    expect(() => open([sheet("Sheet1", rows)])).toThrowError(
      expect.objectContaining({ code: "TOO_MANY_ROWS" }),
    );
  });

  it("refuses a file with a header and nothing under it", () => {
    expect(() => open([sheet("Sheet1", [["ref", "label"]])])).toThrowError(
      expect.objectContaining({ code: "NO_ROWS" }),
    );
  });
});

describe("isImportToken", () => {
  const good = "import/2026/08/0d7c1f2e-9a3b-4c5d-8e6f-1a2b3c4d5e6f.xlsx";

  it("accepts a path this app's storage wrote", () => {
    expect(isImportToken(good)).toBe(true);
    expect(isImportToken(good.replace(".xlsx", ".csv"))).toBe(true);
  });

  it("refuses a path in any other namespace", () => {
    // THE security case. The token travels in the URL, so without this a user
    // holding `data:import` could point the wizard at somebody's attachment
    // and read it back as a table of rows. `lib/storage` only proves a path is
    // inside the root, which an attachment also is.
    expect(isImportToken(good.replace("import/", "attachment/"))).toBe(false);
    expect(isImportToken("org/logo.png")).toBe(false);
  });

  it("refuses traversal and anything hand-written", () => {
    expect(isImportToken("import/../attachment/2026/08/x.pdf")).toBe(false);
    expect(isImportToken("import/2026/08/notauuid.xlsx")).toBe(false);
    expect(isImportToken("import/2026/08/0d7c1f2e-9a3b-4c5d-8e6f-1a2b3c4d5e6f.exe")).toBe(
      false,
    );
    expect(isImportToken(undefined)).toBe(false);
  });
});

describe("the mapping round trip", () => {
  const allowed = new Set(["ref", "label", "barcode"]);

  it("survives the URL unchanged", () => {
    const mapping = ["ref", null, "label", null];
    expect(encodeMapping(mapping)).toBe("ref,,label,");
    expect(decodeMapping("ref,,label,", 4, allowed)).toEqual(mapping);
  });

  it("drops a key the viewer may not map, rather than failing", () => {
    // What a hand-edited URL produces — and also what happens when a field is
    // filtered out by permission (D59) between one page load and the next.
    // Both mean "ignore this column"; neither is worth a dead end.
    expect(decodeMapping("ref,quantity,label", 3, allowed)).toEqual([
      "ref",
      null,
      "label",
    ]);
  });

  it("pads to the file's width when the URL is short", () => {
    expect(decodeMapping("ref", 3, allowed)).toEqual(["ref", null, null]);
    expect(decodeMapping(undefined, 2, allowed)).toEqual([null, null]);
  });
});

describe("samplesOf", () => {
  it("takes the first non-blank values, which is what makes the map screen work", () => {
    // `الرقم` means nothing; `الرقم · 4711130266` means a part number.
    const rows: CellValue[][] = [
      ["", "a"],
      [null, "b"],
      ["4711130266", "c"],
      ["4711130191", "d"],
      ["4711130177", "e"],
      ["4711130155", "f"],
    ];
    expect(samplesOf(rows, 0)).toEqual(["4711130266", "4711130191", "4711130177"]);
  });

  it("returns nothing for a column that is entirely empty", () => {
    expect(samplesOf([[""], [null], [undefined]], 0)).toEqual([]);
  });
});

describe("proposeMapping", () => {
  it("proposes from the fields it is given, and never from the others", () => {
    // The permission filter (D59) is applied to the field LIST before matching,
    // so a viewer without `stock:adjust` gets no quantity proposal at all —
    // rather than one that is refused at the end of the wizard.
    const without = productImportResource.fields.filter(
      (field) => field.key !== "quantity",
    );
    const matches = proposeMapping(["الاسم", "الرصيد"], without);

    expect(matches.map((match) => match.fieldKey)).toEqual(["label", null]);

    // …and with it, the same header lands.
    const withIt = proposeMapping(["الاسم", "الرصيد"], productImportResource.fields);
    expect(withIt.map((match) => match.fieldKey)).toEqual(["label", "quantity"]);
  });
});
