import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeProduct } from "../helpers/fixtures";
import {
  CatalogError,
  createCategory,
  createManufacturer,
  listProducts,
  mergeCategory,
  mergeManufacturer,
  updateCategory,
  updateManufacturer,
} from "@/modules/products/service";

// ---------------------------------------------------------------------------
// Categories and manufacturers (2026-09-22 redesign): they can now be renamed,
// moved, and folded into one another instead of only deleted — and a delete
// was the only way to fix a typo, stripping it off every product that had it.
// ---------------------------------------------------------------------------

const page = { page: 1, pageSize: 50, q: "", sort: null };
const file = (productId: string, categoryId: string) =>
  prisma.productCategoryOnProduct.create({ data: { productId, categoryId } });

describe("categories", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("merges one into another: products follow, sub-categories follow, nothing doubles", async () => {
    const [dup, keep] = await Promise.all([
      createCategory({ name: "فلاتر" }),
      createCategory({ name: "مرشحات" }),
    ]);
    const child = await createCategory({ name: "فلاتر زيت", parentId: dup.id });
    const [a, b] = await Promise.all([makeProduct(), makeProduct()]);
    await Promise.all([file(a.id, dup.id), file(b.id, dup.id), file(b.id, keep.id)]);

    await mergeCategory(dup.id, keep.id);

    const links = await prisma.productCategoryOnProduct.findMany({ where: { categoryId: keep.id } });
    expect(links.map((l) => l.productId).sort()).toEqual([a.id, b.id].sort()); // b once, not twice
    expect((await prisma.productCategory.findUnique({ where: { id: child.id } }))?.parentId).toBe(keep.id);
    expect(await prisma.productCategory.findUnique({ where: { id: dup.id } })).toBeNull();
  });

  it("refuses to put a category under itself or its own sub-category", async () => {
    const top = await createCategory({ name: "أعلى" });
    const mid = await createCategory({ name: "وسط", parentId: top.id });

    await expect(updateCategory(top.id, { name: "أعلى", parentId: mid.id })).rejects.toThrow(CatalogError);
    await expect(mergeCategory(top.id, mid.id)).rejects.toThrow(CatalogError);
    // Moving the child under another top-level one is fine.
    const other = await createCategory({ name: "آخر" });
    await updateCategory(mid.id, { name: "وسط", parentId: other.id });
    expect((await prisma.productCategory.findUnique({ where: { id: mid.id } }))?.parentId).toBe(other.id);
  });
});

describe("manufacturers", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("merges a duplicate make into the one that stays", async () => {
    const [bosch, typo] = await Promise.all([
      createManufacturer({ name: "Bosch" }),
      createManufacturer({ name: "BOSCH " }),
    ]);
    const p = await makeProduct({ manufacturer: { connect: { id: typo.id } } });

    await mergeManufacturer(typo.id, bosch.id);

    expect((await prisma.product.findUnique({ where: { id: p.id } }))?.manufacturerId).toBe(bosch.id);
    expect(await prisma.manufacturer.findUnique({ where: { id: typo.id } })).toBeNull();
  });

  it("names a duplicate on rename rather than failing silently", async () => {
    const [a] = await Promise.all([createManufacturer({ name: "Denso" }), createManufacturer({ name: "NGK" })]);
    await expect(updateManufacturer(a.id, { name: "NGK" })).rejects.toMatchObject({ code: "DUPLICATE_NAME" });
  });

  it("narrows the products list to one make — where its count links", async () => {
    const [denso, ngk] = await Promise.all([
      createManufacturer({ name: "Denso" }),
      createManufacturer({ name: "NGK" }),
    ]);
    const mine = await makeProduct({ manufacturer: { connect: { id: denso.id } } });
    await makeProduct({ manufacturer: { connect: { id: ngk.id } } });

    const { rows } = await listProducts({ ...page, manufacturer: denso.id });
    expect(rows.map((r) => r.id)).toEqual([mine.id]);
  });
});
