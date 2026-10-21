import { beforeEach, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { buildInstructions, buildTemplate } from "@/lib/import/template";
import { productImportResource } from "@/modules/products/import";
import { readWorkbook } from "@/lib/import/parse";

// ---------------------------------------------------------------------------
// The template (spec §8).
//
// The happy path: a user with no old file gets a sheet whose headers already
// match and whose enum columns cannot be typed wrong because Excel itself
// refuses. Screens 2 and 3 then become "yes, looks right, Continue".
//
// The template is EMPTY below its header — no example row, no second sheet.
// It is a file the user types into and hands back, so anything in it that is
// not their data is something they have to delete first. The explanation lives
// in its own download.
//
// The round trip is what the tests assert: whatever `buildTemplate` writes,
// `readWorkbook` and `matchColumns` must read straight back.
// ---------------------------------------------------------------------------

async function open(bytes: Uint8Array) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.buffer as ArrayBuffer);
  return workbook;
}

const template = async (locale: "en" | "ar" = "en") =>
  open(await buildTemplate(productImportResource, locale));

const instructions = async (locale: "en" | "ar" = "en") =>
  open(await buildInstructions(productImportResource, locale));

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("buildTemplate", () => {
  it("is one sheet — the one they fill in", async () => {
    const workbook = await template();
    expect(workbook.worksheets).toHaveLength(1);
  });

  it("writes every field as a header, in registry order", async () => {
    const workbook = await template();
    const headers = workbook.worksheets[0].getRow(1).values as (string | undefined)[];

    const written = headers.filter(Boolean) as string[];
    expect(written).toEqual(productImportResource.fields.map((f) => f.header.en));
  });

  it("holds nothing under the header — no example, no placeholder", async () => {
    // The whole point of the file: row 2 is theirs. A row they have to delete
    // first is a row somebody imports by accident.
    const [sheet] = await readWorkbook(
      await buildTemplate(productImportResource, "en"),
      "template.xlsx",
    );

    // The rows below the header are the dropdowns' carriers and nothing else —
    // every cell in them is empty, which is what `openImport` trims away.
    const values = sheet.rows.slice(1).flat().filter((cell) => cell !== "" && cell != null);
    expect(values).toEqual([]);
  });

  it("writes Arabic headers for an Arabic template", async () => {
    const workbook = await template("ar");
    const headers = workbook.worksheets[0].getRow(1).values as (string | undefined)[];
    expect(headers).toContain("الاسم");
  });

  it("reads its own headers back, so downloading and re-uploading maps cleanly", async () => {
    // The property that makes the template worth shipping. If this ever fails,
    // the happy path is broken and nobody would notice until a user complained.
    const bytes = await buildTemplate(productImportResource, "en");
    const [sheet] = await readWorkbook(bytes, "template.xlsx");

    const { matchColumns } = await import("@/lib/import/match");
    const { matchable } = await import("@/lib/import/fields");
    const matched = matchColumns(sheet.rows[0], matchable(productImportResource.fields));

    expect(matched.every((m) => m.confidence === "exact")).toBe(true);
  });

  it("reads its own ARABIC headers back too", async () => {
    const bytes = await buildTemplate(productImportResource, "ar");
    const [sheet] = await readWorkbook(bytes, "template.xlsx");

    const { matchColumns } = await import("@/lib/import/match");
    const { matchable } = await import("@/lib/import/fields");
    const matched = matchColumns(sheet.rows[0], matchable(productImportResource.fields));

    expect(matched.every((m) => m.confidence === "exact")).toBe(true);
  });

  it("puts a dropdown on every fixed-value column (D55)", async () => {
    // Excel refuses a wrong value before the file ever reaches us.
    const workbook = await template();
    const sheet = workbook.worksheets[0];

    productImportResource.fields.forEach((field, index) => {
      if (!field.options) return;
      const cell = sheet.getCell(2, index + 1);
      expect(cell.dataValidation, `no dropdown on ${field.key}`).toBeTruthy();
      expect(cell.dataValidation?.type).toBe("list");
    });
  });

  it("puts no dropdown on a free-text column", async () => {
    const workbook = await template();
    const labelIndex = productImportResource.fields.findIndex((f) => f.key === "label");
    expect(workbook.worksheets[0].getCell(2, labelIndex + 1).dataValidation).toBeFalsy();
  });

  it("omits a field the viewer may not map (D59)", async () => {
    const bytes = await buildTemplate(productImportResource, "en", {
      exclude: new Set(["quantity", "unitCost"]),
    });
    const [sheet] = await readWorkbook(bytes, "t.xlsx");

    expect(sheet.rows[0]).not.toContain("Opening quantity");
  });
});

describe("buildInstructions", () => {
  it("is its own file, one sheet", async () => {
    const workbook = await instructions();
    expect(workbook.worksheets).toHaveLength(1);
  });

  it("gives one row per field, plus a header", async () => {
    const workbook = await instructions();
    expect(workbook.worksheets[0].rowCount).toBe(
      productImportResource.fields.length + 1,
    );
  });

  it("says a name is needed in one language or the other", async () => {
    // Neither name column is `required` on its own — an English-only row is
    // valid — so the rule lives in the help text rather than the "needed" cell.
    const sheet = (await instructions()).worksheets[0];
    const labelRow = productImportResource.fields.findIndex((f) => f.key === "label") + 2;
    const rowText = [1, 2, 3, 4].map((c) => String(sheet.getCell(labelRow, c).value)).join(" ");
    expect(rowText).toMatch(/required unless an English name is given/i);
  });

  it("keeps the examples, which is where they belong now", async () => {
    const sheet = (await instructions()).worksheets[0];
    const refRow = productImportResource.fields.findIndex((f) => f.key === "ref") + 2;
    expect(String(sheet.getCell(refRow, 5).value)).toBe("P0001");
  });

  it("omits a field the viewer may not map, exactly as the template does", async () => {
    const workbook = await instructions();
    const limited = await open(
      await buildInstructions(productImportResource, "en", {
        exclude: new Set(["quantity", "unitCost"]),
      }),
    );
    expect(limited.worksheets[0].rowCount).toBe(
      workbook.worksheets[0].rowCount - 2,
    );
  });
});
