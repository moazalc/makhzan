import { beforeEach, describe, expect, it, vi } from "vitest";

// Same stub as endpoint.test.ts, and for the same reason: `getLocale()` reads
// cookies and the audit row reads request headers, neither of which exists
// outside an HTTP request. Everything below it is real.
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "en" }) }),
  headers: async () => new Headers({ "x-request-id": "test-request" }),
}));

const { prisma, finishSetup, resetDb } = await import("../helpers/db");
const { asSuperAdmin } = await import("../helpers/auth");
const { GET } = await import("@/app/api/export/[resource]/route");
const { readWorkbook } = await import("@/lib/import/parse");
const { matchColumns } = await import("@/lib/import/match");
const { matchable } = await import("@/lib/import/fields");
const { planImport } = await import("@/lib/import/plan");
const { productImportResource } = await import("@/modules/products/import");
const { buildTemplate } = await import("@/lib/import/template");

// ---------------------------------------------------------------------------
// The round trip (the reason the products export is the template).
//
// Export the catalogue, open the file, upload it back. Nothing in between: no
// mapping step, no renamed headers, no cell the coercion layer refuses. This is
// the test that keeps the two halves in step — the export columns are derived
// from the import registry, and if that derivation ever drifts, this fails
// before a user finds out with a 400-error import.
// ---------------------------------------------------------------------------

function exportProducts() {
  return GET(new Request("http://localhost/api/export/products?format=xlsx"), {
    params: Promise.resolve({ resource: "products" }),
  });
}

async function exported() {
  const response = await exportProducts();
  expect(response.status).toBe(200);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const [sheet] = await readWorkbook(bytes, "products.xlsx");
  return sheet;
}

async function seed() {
  const manufacturer = await prisma.manufacturer.create({
    data: { name: "بوش", nameEn: "Bosch", country: "DE" },
  });
  const filters = await prisma.productCategory.create({ data: { name: "فلاتر" } });
  const engine = await prisma.productCategory.create({ data: { name: "محرك" } });

  return prisma.product.create({
    data: {
      ref: "P-RT-1",
      label: "فلتر زيت",
      labelEn: "Oil filter",
      alternativeNumber: "4711130266",
      oemNumber: "90915-YZZE1",
      manufacturerId: manufacturer.id,
      categories: {
        create: [{ categoryId: filters.id }, { categoryId: engine.id }],
      },
      nature: "OIL",
      country: "DE",
      currency: "USD",
      sellPrice: "45.00",
      retailPrice: "55.00",
      costPriceMain: "32.00",
      taxRate: "5.00",
      forSale: true,
      forPurchase: true,
      unit: "PIECE",
      minStock: "4",
      carName: "Toyota Corolla",
      position: "FRONT",
      side: "RIGHT",
      boxType: "C",
      notePublic: "ملاحظة",
    },
  });
}

beforeEach(async () => {
  await resetDb();
  await finishSetup();
  await asSuperAdmin();
});

describe("the products export, re-imported", () => {
  it("writes the template's own headers, in the template's order", async () => {
    await seed();
    const sheet = await exported();

    // Compared against the actual template download rather than against a
    // hand-written list, so the two can only agree.
    const [blank] = await readWorkbook(
      await buildTemplate(productImportResource, "en", {
        exclude: new Set(["quantity", "unitCost"]),
      }),
      "template.xlsx",
    );
    expect(sheet.rows[0]).toEqual(blank.rows[0]);
  });

  it("maps every column exactly, so the wizard needs no decisions", async () => {
    await seed();
    const sheet = await exported();

    const matched = matchColumns(sheet.rows[0], matchable(productImportResource.fields));
    expect(matched.every((match) => match.confidence === "exact")).toBe(true);
  });

  it("re-imports its own rows without a single error", async () => {
    await seed();
    const sheet = await exported();

    // Imported into an EMPTY catalogue, which is what the round trip is for:
    // moving a catalogue somewhere, or rebuilding one from a file that was
    // edited in Excel. Re-importing on top of the same rows is a different
    // question — the wizard creates, so an existing code is a DUPLICATE_REF,
    // and that is the import's own contract rather than the file's.
    await resetDb();
    await finishSetup();
    await asSuperAdmin();

    const matched = matchColumns(sheet.rows[0], matchable(productImportResource.fields));
    const plan = await planImport({
      resource: productImportResource,
      headers: sheet.rows[0],
      rows: sheet.rows.slice(1),
      mapping: matched.map((match) => match.fieldKey),
    });

    expect(plan.counts.failed).toBe(0);
    expect(plan.counts.ready).toBe(1);
  });

  it("carries the values back as VALUES, not as rendered cells", async () => {
    await seed();
    const sheet = await exported();

    const header = sheet.rows[0] as string[];
    const row = sheet.rows[1];
    const at = (name: string) => row[header.indexOf(name)];

    expect(at("Code")).toBe("P-RT-1");
    expect(at("Name (Arabic)")).toBe("فلتر زيت");
    // The brand and the categories by NAME — the import resolves them, and an
    // id in the file would be meaningless in Excel.
    expect(at("Manufacturer")).toBe("بوش");
    expect(String(at("Categories")).split(", ").sort()).toEqual(["فلاتر", "محرك"]);
    // Enums as the words the template's own dropdown offers.
    expect(at("Nature")).toBe("Oil");
    expect(at("Unit")).toBe("Piece");
    expect(at("Front / Rear")).toBe("Front");
    // Money as a number, so the sheet still sums.
    expect(at("Wholesale price")).toBe(45);
    expect(at("Currency")).toBe("USD");
    expect(at("For purchase")).toBe(true);
  });

  it("leaves the opening-stock columns out — they are not product facts", async () => {
    // Re-importing them against products that already exist would count the
    // same stock a second time (D56/D60).
    await seed();
    const sheet = await exported();

    expect(sheet.rows[0]).not.toContain("Opening quantity");
    expect(sheet.rows[0]).not.toContain("Opening unit cost (USD)");
  });
});
