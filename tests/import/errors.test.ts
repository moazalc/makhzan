import { beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { buildProblemFile, describeRow, errorText, failedRows } from "@/lib/import/errors";
import { matchColumns } from "@/lib/import/match";
import { matchable } from "@/lib/import/fields";
import { planImport } from "@/lib/import/plan";
import { readWorkbook } from "@/lib/import/parse";
import { productImportResource } from "@/modules/products/import";
import en from "@/lib/i18n/dictionaries/en";

// ---------------------------------------------------------------------------
// The problem-rows round trip (D44).
//
// Errors do not block the import. The good rows commit, the failures come back
// as a file, the user fixes them in Excel and drops it back on the upload
// screen. The loop only closes if the returned file is re-importable AS IT
// STANDS — their headers, unchanged, plus a column the matcher already ignores
// by name. That is what these tests hold.
// ---------------------------------------------------------------------------

const text = errorText(
  productImportResource.fields,
  "en",
  en.productsImport.errors,
  en.productsImport.errors.UNKNOWN,
);

/** Their headers, not ours — the point of the whole exercise. */
const HEADERS = ["Part No", "Item name", "Price"];

async function planOf(rows: string[][]) {
  return planImport({
    resource: productImportResource,
    headers: HEADERS,
    rows,
    mapping: ["ref", "label", "sellPrice"],
  });
}

async function problemSheet(rows: string[][]) {
  const plan = await planOf(rows);
  const bytes = await buildProblemFile({
    plan,
    headers: HEADERS,
    locale: "en",
    text,
    sheetName: "Sheet1",
  });
  const [sheet] = await readWorkbook(bytes, "errors.xlsx");
  return { plan, sheet };
}

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("buildProblemFile", () => {
  it("returns the user's own columns, unchanged, plus Row and Error", async () => {
    const { sheet } = await problemSheet([
      ["P1", "فلتر زيت", "45"],
      ["P2", "", "10"],
    ]);

    expect(sheet.rows[0]).toEqual(["Row", ...HEADERS, "Error"]);
    // Only the failure. The good row went into the catalogue and has no
    // business coming back out.
    expect(sheet.rows).toHaveLength(2);
    expect(sheet.rows[1].slice(0, 4)).toEqual([3, "P2", "", "10"]);
  });

  it("re-imports without a trip through the mapping screen", async () => {
    // THE property. `Row` and `Error` are reserved in match.ts, so the returned
    // file's columns match the same fields the original's did — which is what
    // makes the round trip one click each way rather than one click and a
    // remap.
    const { sheet } = await problemSheet([["P2", "", "10"]]);

    const fields = matchable(productImportResource.fields);
    const before = matchColumns(HEADERS, fields).map((match) => match.fieldKey);
    const after = matchColumns(sheet.rows[0], fields).map((match) => match.fieldKey);

    // Their columns match to exactly what they matched to the first time,
    // with our two reserved ones ignored on either end.
    expect(after).toEqual([null, ...before, null]);
  });

  it("names the row by its number in the ORIGINAL file", async () => {
    // Someone reads "row 4" here and opens row 4 of their own file. If the
    // numbering restarted at 1 the column would be worse than absent.
    const { sheet } = await problemSheet([
      ["P1", "فلتر", "45"],
      ["P2", "طرمبة", "50"],
      ["P3", "", "10"],
    ]);
    expect(sheet.rows[1][0]).toBe(4);
  });

  it("writes the column name into the message, so it points at a cell", async () => {
    const { sheet } = await problemSheet([["P2", "بواجي", "not a price"]]);
    const message = String(sheet.rows[1].at(-1));

    expect(message).toContain(productImportResource.fields.find((f) => f.key === "sellPrice")!.header.en);
    expect(message).toContain(en.productsImport.errors.INVALID_NUMBER);
  });
});

describe("describeRow", () => {
  it("reports every problem in one cell, not just the first", async () => {
    // A row with a bad price AND a missing name would otherwise take two round
    // trips to fix, and the second is the one where people give up.
    const plan = await planOf([["P9", "", "not a price"]]);
    const [row] = failedRows(plan);
    const message = describeRow(row.errors, text);

    expect(message).toContain(en.productsImport.errors.REQUIRED);
    expect(message).toContain(en.productsImport.errors.INVALID_NUMBER);
  });

  it("says a whole-row problem once, without a column name", async () => {
    const plan = await planOf([
      ["SAME", "فلتر", "10"],
      ["SAME", "طرمبة", "20"],
    ]);
    const messages = failedRows(plan).map((row) => describeRow(row.errors, text));

    expect(messages).toHaveLength(2);
    for (const message of messages) {
      expect(message).toContain(en.productsImport.errors.DUPLICATE_IN_FILE);
    }
  });
});
