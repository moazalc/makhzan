import { beforeEach, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { buildTemplate } from "@/lib/import/template";
import { productImportResource } from "@/modules/products/import";
import { readWorkbook } from "@/lib/import/parse";

// ---------------------------------------------------------------------------
// The template (spec §8).
//
// The happy path: a user with no old file gets a sheet whose headers already
// match, whose enum columns cannot be typed wrong because Excel itself refuses,
// and whose second sheet explains every column. Screens 2 and 3 then become
// "yes, looks right, Continue".
//
// The round trip is what the tests assert: whatever `buildTemplate` writes,
// `readWorkbook` and `matchColumns` must read straight back.
// ---------------------------------------------------------------------------

async function template(locale: "en" | "ar" = "en") {
  const bytes = await buildTemplate(productImportResource, locale);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.buffer as ArrayBuffer);
  return workbook;
}

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("buildTemplate", () => {
  it("has a data sheet and an instructions sheet", async () => {
    const workbook = await template();
    expect(workbook.worksheets).toHaveLength(2);
  });

  it("writes every field as a header, in registry order", async () => {
    const workbook = await template();
    const headers = workbook.worksheets[0].getRow(1).values as (string | undefined)[];

    const written = headers.filter(Boolean) as string[];
    expect(written).toEqual(productImportResource.fields.map((f) => f.header.en));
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

  it("gives the instructions sheet one row per field, plus a header", async () => {
    const workbook = await template();
    expect(workbook.worksheets[1].rowCount).toBe(productImportResource.fields.length + 1);
  });

  it("marks the required fields in the instructions", async () => {
    const workbook = await template();
    const sheet = workbook.worksheets[1];

    const labelRow = productImportResource.fields.findIndex((f) => f.key === "label") + 2;
    expect(String(sheet.getCell(labelRow, 2).value)).toMatch(/required/i);
  });

  it("carries an example row that is itself importable", async () => {
    // An example nobody can import is a trap, not a help.
    const bytes = await buildTemplate(productImportResource, "en");
    const [sheet] = await readWorkbook(bytes, "template.xlsx");

    const { planImport } = await import("@/lib/import/plan");
    const { matchColumns } = await import("@/lib/import/match");
    const { matchable } = await import("@/lib/import/fields");

    const matched = matchColumns(sheet.rows[0], matchable(productImportResource.fields));
    const plan = await planImport({
      resource: productImportResource,
      headers: sheet.rows[0],
      rows: [sheet.rows[1]],
      mapping: matched.map((m) => m.fieldKey),
    });

    expect(plan.counts.failed).toBe(0);
    expect(plan.counts.ready).toBe(1);
  });

  it("omits a field the viewer may not map (D59)", async () => {
    const bytes = await buildTemplate(productImportResource, "en", {
      exclude: new Set(["quantity", "unitCost"]),
    });
    const [sheet] = await readWorkbook(bytes, "t.xlsx");

    expect(sheet.rows[0]).not.toContain("Opening quantity");
  });
});
