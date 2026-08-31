import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import {
  archiveProduct,
  createProduct,
  findProductDuplicates,
} from "@/modules/products/service";
import type { ProductInput } from "@/modules/products/schema";

// ---------------------------------------------------------------------------
// Duplicate detection for products, end to end against the database.
//
// The key rules are pinned in tests/dupe-keys.test.ts and the field list in
// tests/products/dedupe.test.ts. What is proven HERE is the two claims a
// catalogue actually depends on: that the same part number found in a
// DIFFERENT box still matches, and that the English name of an Arabic-named
// part still matches. Those are the two ways a part gets entered twice.
// ---------------------------------------------------------------------------

const part = (over: Partial<ProductInput> = {}): ProductInput =>
  ({
    label: "فلتر زيت",
    forSale: true,
    forPurchase: true,
    priceLocked: false,
    currency: "LYD",
    unit: "PIECE",
    categoryIds: [],
    ...over,
  }) as ProductInput;

describe("findProductDuplicates", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("matches an OEM number typed into the alternative-number box", async () => {
    // The commonest way a part gets entered twice: the same number, a
    // different box, because that is the box the person was looking at.
    const existing = await createProduct(part({ oemNumber: "MB-123456" }));

    const found = await findProductDuplicates(
      part({ label: "اسم اخر", alternativeNumber: "mb123456" }),
    );

    expect(found.map((p) => p.id)).toEqual([existing.id]);
    expect(found[0].matchedOn).toEqual(["code"]);
  });

  it("matches a barcode against a part number", async () => {
    const existing = await createProduct(part({ barcode: "MB123456" }));

    const found = await findProductDuplicates(
      part({ label: "اسم اخر", oemNumber: "MB-123 456" }),
    );

    expect(found.map((p) => p.id)).toEqual([existing.id]);
  });

  it("matches the English name of an Arabic-named part", async () => {
    const existing = await createProduct(
      part({ label: "فلتر زيت", labelEn: "Oil Filter" }),
    );

    const found = await findProductDuplicates(part({ label: "oil filter" }));

    expect(found.map((p) => p.id)).toEqual([existing.id]);
    expect(found[0].matchedOn).toEqual(["name"]);
  });

  it("finds an ARCHIVED part and surfaces its status", async () => {
    const existing = await createProduct(part({ oemNumber: "MB-123456" }));
    await archiveProduct(existing.id);

    const found = await findProductDuplicates(part({ oemNumber: "MB123456" }));

    expect(found.map((p) => p.id)).toEqual([existing.id]);
    expect(found[0].status).toBe("ARCHIVED");
  });

  it("carries the ref, so the warning can name the part somebody must go look at", async () => {
    const existing = await createProduct(part({ oemNumber: "MB-123456" }));

    const found = await findProductDuplicates(part({ oemNumber: "MB123456" }));

    expect(found[0].ref).toBe(existing.ref);
  });

  it("ignores a part that shares nothing", async () => {
    await createProduct(part({ label: "طرمبة ماء", oemNumber: "WP-999" }));

    expect(
      await findProductDuplicates(part({ label: "فلتر زيت", oemNumber: "MB-111" })),
    ).toEqual([]);
  });

  it("matches nobody when nothing identifying was submitted", async () => {
    await createProduct(part({ label: "فلتر زيت" }));

    expect(await findProductDuplicates(part({ label: undefined }))).toEqual([]);
  });

  it("writes the keys on create", async () => {
    const created = await createProduct(part({ oemNumber: "MB-123456" }));

    const row = await prisma.product.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.dupeKeys).toEqual(
      expect.arrayContaining(["name:فلتر زيت", "code:MB123456"]),
    );
  });
});
