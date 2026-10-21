import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeProduct } from "../helpers/fixtures";
import { planImport } from "@/lib/import/plan";
import { productImportResource } from "@/modules/products/import";

// ---------------------------------------------------------------------------
// The plan (spec §7).
//
// Everything the review screen renders and everything the commit needs, built
// WITHOUT writing anything. The three whole-file passes are what a per-row
// check cannot do: duplicates inside the file, collisions with the database,
// and the set of relations that would have to be created.
// ---------------------------------------------------------------------------

/** Build the {header row, data rows} shape the planner takes. */
function sheet(headers: string[], ...rows: string[][]) {
  return { headers, rows };
}

async function plan(
  input: { headers: string[]; rows: string[][] },
  overrides: Parameters<typeof planImport>[0]["overrides"] = {},
) {
  return planImport({
    resource: productImportResource,
    headers: input.headers,
    rows: input.rows,
    // Straight mapping: header i → the field whose key matches it. Tests name
    // fields by key so a mapping mistake here can't be confused for a bug.
    mapping: input.headers.map((key) => key || null),
    overrides,
  });
}

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("planImport — per row", () => {
  it("turns a good row into a ready product", async () => {
    const result = await plan(sheet(["label", "sellPrice"], ["فلتر زيت", "45"]));

    expect(result.counts).toMatchObject({ ready: 1, failed: 0, empty: 0 });
    expect(result.rows[0]).toMatchObject({ status: "ready" });
  });

  it("coerces on the way in, so a messy cell is not a failure", async () => {
    const result = await plan(sheet(["label", "sellPrice"], ["فلتر", "١,٢٥٠.٠٠"]));

    expect(result.counts.ready).toBe(1);
    const row = result.rows[0];
    if (row.status !== "ready") throw new Error("expected ready");
    expect(row.input.sellPrice).toBe("1250.00");
  });

  it("fails a row whose price cannot be read", async () => {
    const result = await plan(sheet(["label", "sellPrice"], ["فلتر", "غير معروف جدا"]));

    const row = result.rows[0];
    if (row.status !== "failed") throw new Error("expected failed");
    expect(row.errors[0]).toMatchObject({ field: "sellPrice", code: "INVALID_NUMBER" });
  });

  it("fails a row with no name, because a product without one is not a product", async () => {
    const result = await plan(sheet(["label", "sellPrice"], ["", "45"]));

    const row = result.rows[0];
    if (row.status !== "failed") throw new Error("expected failed");
    expect(row.errors[0]).toMatchObject({ field: "label", code: "REQUIRED" });
  });

  it("accepts a row named only in English, carrying that name as the Arabic one too", async () => {
    const result = await plan(sheet(["label", "labelEn", "sellPrice"], ["", "Fog lamp", "45"]));

    const row = result.rows[0];
    if (row.status !== "ready") throw new Error("expected ready");
    expect(row.input.label).toBe("Fog lamp");
  });

  it("classifies a wholly blank row as empty rather than as an error", async () => {
    // A trailing block of these is normal. Reporting them as failures would
    // turn a clean file into three hundred problems.
    const result = await plan(sheet(["label", "sellPrice"], ["فلتر", "45"], ["", ""]));

    expect(result.counts).toMatchObject({ ready: 1, failed: 0, empty: 1 });
  });

  it("keeps the file's own row numbers, counting the header", async () => {
    // The user is told "row 3" and opens row 3 in Excel.
    const result = await plan(sheet(["label"], ["فلتر"], [""], ["", ""]));

    expect(result.rows.map((r) => r.n)).toEqual([2, 3, 4]);
  });

  it("ignores a column mapped to nothing", async () => {
    const result = await planImport({
      resource: productImportResource,
      headers: ["label", "الكمية بالصندوق"],
      rows: [["فلتر", "لا يهم"]],
      mapping: ["label", null],
      overrides: {},
    });

    expect(result.counts.ready).toBe(1);
  });
});

describe("planImport — duplicates inside the file", () => {
  it("fails BOTH rows sharing a code, rather than picking a winner", async () => {
    // Silently keeping one would hide a file that is wrong.
    const result = await plan(
      sheet(["ref", "label"], ["P100", "فلتر"], ["P100", "مكبح"]),
    );

    expect(result.counts).toMatchObject({ ready: 0, failed: 2 });
    for (const row of result.rows) {
      if (row.status !== "failed") throw new Error("expected failed");
      expect(row.errors[0].code).toBe("DUPLICATE_IN_FILE");
    }
  });

  it("fails both rows sharing a barcode", async () => {
    const result = await plan(
      sheet(["label", "barcode"], ["فلتر", "999"], ["مكبح", "999"]),
    );
    expect(result.counts.failed).toBe(2);
  });

  it("does not treat two blank codes as duplicates of each other", async () => {
    // Blank means "generate one", and every row is entitled to that.
    const result = await plan(sheet(["ref", "label"], ["", "فلتر"], ["", "مكبح"]));
    expect(result.counts.ready).toBe(2);
  });
});

describe("planImport — collisions with what is already stored", () => {
  it("reports a code that already exists instead of importing it (D46)", async () => {
    await makeProduct({ ref: "P900", label: "قديم" });

    const result = await plan(sheet(["ref", "label"], ["P900", "جديد"]));

    const row = result.rows[0];
    if (row.status !== "failed") throw new Error("expected failed");
    expect(row.errors[0].code).toBe("DUPLICATE_REF");
  });

  it("reports a barcode that already exists", async () => {
    await makeProduct({ ref: "P901", label: "قديم", barcode: "555000" });

    const result = await plan(sheet(["label", "barcode"], ["جديد", "555000"]));

    const row = result.rows[0];
    if (row.status !== "failed") throw new Error("expected failed");
    expect(row.errors[0].code).toBe("DUPLICATE_BARCODE");
  });

  it("leaves an unrelated code alone", async () => {
    await makeProduct({ ref: "P902", label: "قديم" });
    const result = await plan(sheet(["ref", "label"], ["P903", "جديد"]));
    expect(result.counts.ready).toBe(1);
  });
});

describe("planImport — relations", () => {
  it("matches a manufacturer that already exists", async () => {
    await prisma.manufacturer.create({ data: { name: "بوش" } });

    const result = await plan(sheet(["label", "manufacturerName"], ["فلتر", "بوش"]));

    expect(result.newManufacturers).toEqual([]);
    const row = result.rows[0];
    if (row.status !== "ready") throw new Error("expected ready");
    expect(row.manufacturerName).toBe("بوش");
  });

  it("matches across spelling, so one brand does not become two", async () => {
    // The D50 payoff. "بوش " with a trailing space is the same brand.
    await prisma.manufacturer.create({ data: { name: "بوش" } });

    const result = await plan(sheet(["label", "manufacturerName"], ["فلتر", "بوش "]));

    expect(result.newManufacturers).toEqual([]);
  });

  it("lists an unknown manufacturer as one that will be created", async () => {
    const result = await plan(sheet(["label", "manufacturerName"], ["فلتر", "Denso"]));

    expect(result.newManufacturers).toEqual(["Denso"]);
  });

  it("lists a new manufacturer once however many rows use it", async () => {
    const result = await plan(
      sheet(
        ["label", "manufacturerName"],
        ["فلتر", "Denso"],
        ["مكبح", "Denso"],
        ["زيت", "NGK"],
      ),
    );

    expect(result.newManufacturers.sort()).toEqual(["Denso", "NGK"]);
  });

  it("applies an override, merging one spelling into an existing brand (D49)", async () => {
    // This is the screen that catches a file carrying both "Bosch" and "بوش".
    const existing = await prisma.manufacturer.create({ data: { name: "بوش" } });

    const result = await plan(
      sheet(["label", "manufacturerName"], ["فلتر", "Bosch"]),
      { manufacturers: { Bosch: existing.id } },
    );

    expect(result.newManufacturers).toEqual([]);
    const row = result.rows[0];
    if (row.status !== "ready") throw new Error("expected ready");
    expect(row.manufacturerId).toBe(existing.id);
  });

  it("splits a category list on commas", async () => {
    const result = await plan(
      sheet(["label", "categoryNames"], ["فلتر", "فلاتر, محرك"]),
    );

    expect(result.newCategories.sort()).toEqual(["فلاتر", "محرك"]);
  });

  it("splits a category list on the Arabic semicolon too", async () => {
    const result = await plan(sheet(["label", "categoryNames"], ["فلتر", "فلاتر؛ محرك"]));
    expect(result.newCategories).toHaveLength(2);
  });

  it("matches an existing category rather than creating a second one", async () => {
    await prisma.productCategory.create({ data: { name: "فلاتر" } });
    const result = await plan(sheet(["label", "categoryNames"], ["فلتر", "فلاتر"]));
    expect(result.newCategories).toEqual([]);
  });
});

describe("planImport — opening stock (D56)", () => {
  it("carries a quantity through as opening stock", async () => {
    const result = await plan(sheet(["label", "quantity"], ["فلتر", "12"]));

    const row = result.rows[0];
    if (row.status !== "ready") throw new Error("expected ready");
    expect(row.quantity).toBe("12");
  });

  it("totals the opening quantities, the number a person notices is wrong", async () => {
    // A misread thousands separator is invisible row by row and obvious here.
    const result = await plan(
      sheet(["label", "quantity"], ["فلتر", "12"], ["مكبح", "8"], ["زيت", ""]),
    );

    expect(result.totalQuantity).toBe("20");
  });

  it("refuses a negative opening quantity", async () => {
    const result = await plan(sheet(["label", "quantity"], ["فلتر", "-5"]));

    const row = result.rows[0];
    if (row.status !== "failed") throw new Error("expected failed");
    expect(row.errors[0]).toMatchObject({ field: "quantity", code: "NEGATIVE_QUANTITY" });
  });

  it("reports no stock at all when the column is not mapped", async () => {
    const result = await plan(sheet(["label"], ["فلتر"]));
    expect(result.totalQuantity).toBe("0");
    expect(result.needsWarehouse).toBe(false);
  });

  it("says a warehouse must be chosen once a quantity is present", async () => {
    const result = await plan(sheet(["label", "quantity"], ["فلتر", "12"]));
    expect(result.needsWarehouse).toBe(true);
  });
});
