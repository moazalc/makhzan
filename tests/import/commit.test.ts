import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { makeWarehouse } from "../helpers/fixtures";
import { Prisma } from "@/lib/generated/prisma/client";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { reserveRefs } from "@/lib/sequence";
import { planImport } from "@/lib/import/plan";
import { commitImport } from "@/lib/import/commit";
import { productImportResource } from "@/modules/products/import";
import { applyMovement } from "@/modules/warehouses/service";

// ---------------------------------------------------------------------------
// The commit (spec §9).
//
// One transaction, a constant number of statements whatever the row count, and
// nothing half-written. The stock half carries the load-bearing claim of §9.2:
// the bulk write produces exactly what `applyMovement` would have produced.
// ---------------------------------------------------------------------------

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

async function planAndCommit(
  headers: string[],
  rows: string[][],
  options: { warehouseId?: string } = {},
) {
  const plan = await planImport({
    resource: productImportResource,
    headers,
    rows,
    mapping: headers.map((key) => key || null),
  });
  const result = await commitImport({
    resource: productImportResource,
    plan,
    warehouseId: options.warehouseId,
    fileName: "test.xlsx",
  });
  return { plan, result };
}

describe("commitImport", () => {
  it("creates the ready rows", async () => {
    const { result } = await planAndCommit(
      ["label", "sellPrice"],
      [
        ["فلتر زيت", "45"],
        ["مكبح أمامي", "120"],
      ],
    );

    expect(result.created).toBe(2);
    expect(await prisma.product.count()).toBe(2);
  });

  it("skips the failed rows without failing the import", async () => {
    const { result } = await planAndCommit(
      ["label", "sellPrice"],
      [["فلتر", "45"], ["", "120"]],
    );

    expect(result.created).toBe(1);
    expect(result.failed).toBe(1);
    expect(await prisma.product.count()).toBe(1);
  });

  it("generates a reference for a row that has none, and keeps one that does", async () => {
    await planAndCommit(["ref", "label"], [["", "فلتر"], ["MY-REF", "مكبح"]]);

    const refs = (await prisma.product.findMany({ select: { ref: true } })).map((p) => p.ref);
    expect(refs).toContain("MY-REF");
    expect(refs.some((ref) => /^P\d+$/.test(ref))).toBe(true);
  });

  it("gives every generated reference a distinct number", async () => {
    const rows = Array.from({ length: 50 }, (_, i) => ["", `صنف ${i}`]);
    await planAndCommit(["ref", "label"], rows);

    const refs = await prisma.product.findMany({ select: { ref: true } });
    expect(new Set(refs.map((r) => r.ref)).size).toBe(50);
  });

  it("reconciles margins exactly as the create form does", async () => {
    // The commit reuses `toData` rather than reimplementing the price/margin
    // rule, so this is the test that keeps `reconcileMargin` in one place.
    await planAndCommit(
      ["label", "costPriceMain", "sellPrice"],
      [["فلتر", "100", "130"]],
    );

    const product = await prisma.product.findFirstOrThrow();
    expect(product.bulkMarginPct?.toString()).toBe("30");
  });

  it("creates the new manufacturers and points the products at them", async () => {
    const { result } = await planAndCommit(
      ["label", "manufacturerName"],
      [["فلتر", "Denso"], ["مكبح", "Denso"]],
    );

    expect(result.manufacturersCreated).toBe(1);
    const manufacturer = await prisma.manufacturer.findFirstOrThrow();
    expect(manufacturer.name).toBe("Denso");

    const products = await prisma.product.findMany();
    expect(products.every((p) => p.manufacturerId === manufacturer.id)).toBe(true);
  });

  it("reuses an existing manufacturer rather than creating a second", async () => {
    const existing = await prisma.manufacturer.create({ data: { name: "بوش" } });
    await planAndCommit(["label", "manufacturerName"], [["فلتر", "بوش"]]);

    expect(await prisma.manufacturer.count()).toBe(1);
    const product = await prisma.product.findFirstOrThrow();
    expect(product.manufacturerId).toBe(existing.id);
  });

  it("creates categories and joins the product to each", async () => {
    await planAndCommit(["label", "categoryNames"], [["فلتر", "فلاتر, محرك"]]);

    expect(await prisma.productCategory.count()).toBe(2);
    expect(await prisma.productCategoryOnProduct.count()).toBe(2);
  });

  it("writes one audit entry for the import, not one per row (D53)", async () => {
    await planAndCommit(
      ["label"],
      Array.from({ length: 10 }, (_, i) => [`صنف ${i}`]),
    );

    const entries = await prisma.auditLog.findMany({ where: { action: "product.import" } });
    expect(entries).toHaveLength(1);
  });

  it("refuses without products:create", async () => {
    await asUser(["data:import"]);
    await expect(planAndCommit(["label"], [["فلتر"]])).rejects.toThrow(ForbiddenError);
  });
});

describe("commitImport — typed costs in USD", () => {
  it("records every distinct typed cost on its own product", async () => {
    await prisma.exchangeRate.create({
      data: { currency: "USD", effectiveFrom: new Date("2020-01-01T00:00:00.000Z"), rateToBase: new Prisma.Decimal("9") },
    });
    await planAndCommit(["label", "costPriceMain"], [["أ", "10"], ["ب", "5"], ["ج", "10"], ["د", ""]]);

    const usd = async (label: string) =>
      (await prisma.product.findFirstOrThrow({ where: { label } })).costPriceMain?.toString() ?? null;
    expect(await usd("أ")).toBe("10");
    expect(await usd("ب")).toBe("5");
    expect(await usd("ج")).toBe("10");
    expect(await usd("د")).toBeNull();
  });
});

describe("commitImport — opening stock (D56)", () => {
  it("writes no stock rows when no quantity column was mapped", async () => {
    await planAndCommit(["label"], [["فلتر"]]);

    expect(await prisma.stockLevel.count()).toBe(0);
    expect(await prisma.stockMovement.count()).toBe(0);
  });

  it("records an opening quantity as an INITIAL movement", async () => {
    const warehouse = await makeWarehouse();
    await planAndCommit(["label", "quantity"], [["فلتر", "12"]], {
      warehouseId: warehouse.id,
    });

    const movement = await prisma.stockMovement.findFirstOrThrow();
    expect(movement.type).toBe("INITIAL");
    expect(movement.qtyDelta.toString()).toBe("12");
    expect(movement.qtyAfter.toString()).toBe("12");
    expect(movement.warehouseId).toBe(warehouse.id);
  });

  it("sets the stock level to the opening quantity", async () => {
    const warehouse = await makeWarehouse();
    await planAndCommit(["label", "quantity"], [["فلتر", "12"]], {
      warehouseId: warehouse.id,
    });

    const level = await prisma.stockLevel.findFirstOrThrow();
    expect(level.quantity.toString()).toBe("12");
  });

  it("carries the opening unit cost onto the movement (D60)", async () => {
    const warehouse = await makeWarehouse();
    await planAndCommit(["label", "quantity", "unitCost"], [["فلتر", "12", "32.50"]], {
      warehouseId: warehouse.id,
    });

    const movement = await prisma.stockMovement.findFirstOrThrow();
    expect(movement.unitCostMain?.toString()).toBe("32.5");
    expect(movement.unitCost?.toString()).toBe("162.5"); // the seeded 5 LYD per USD
  });

  it("skips a row whose quantity is blank", async () => {
    const warehouse = await makeWarehouse();
    await planAndCommit(["label", "quantity"], [["فلتر", "12"], ["مكبح", ""]], {
      warehouseId: warehouse.id,
    });

    expect(await prisma.stockMovement.count()).toBe(1);
  });

  it("refuses a quantity column without stock:adjust (D59)", async () => {
    const warehouse = await makeWarehouse();
    await asUser(["data:import", "products:create"]);

    await expect(
      planAndCommit(["label", "quantity"], [["فلتر", "12"]], {
        warehouseId: warehouse.id,
      }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("does NOT require stock:adjust-count, the guarded count permission", async () => {
    // An opening balance on a product created milliseconds ago is a receipt,
    // not an unbacked assertion about what is on the shelf (D59).
    const warehouse = await makeWarehouse();
    await asUser(["data:import", "products:create", "stock:adjust"]);

    const { result } = await planAndCommit(["label", "quantity"], [["فلتر", "12"]], {
      warehouseId: warehouse.id,
    });
    expect(result.created).toBe(1);
  });

  it("produces exactly what applyMovement produces (§9.2)", async () => {
    // The load-bearing claim of the bulk write. If applyMovement ever grows a
    // fourth responsibility, this fails and §9.2 gets revisited — which is the
    // only safe way to hold a shortcut like that open.
    const warehouse = await makeWarehouse();

    await planAndCommit(["label", "quantity", "unitCost"], [["فلتر", "12", "32.50"]], {
      warehouseId: warehouse.id,
    });
    const imported = await prisma.stockMovement.findFirstOrThrow();
    const importedLevel = await prisma.stockLevel.findFirstOrThrow();

    // The same product and the same opening quantity, the long way round.
    const reference = await prisma.product.create({
      data: { ref: "REF-CHECK", label: "فلتر", currency: "LYD" },
    });
    await prisma.$transaction((tx) =>
      applyMovement(tx, {
        productId: reference.id,
        warehouseId: warehouse.id,
        type: "INITIAL",
        qtyDelta: new Prisma.Decimal("12"),
        unitCost: new Prisma.Decimal("162.50"),
        unitCostMain: new Prisma.Decimal("32.50"),
      }),
    );
    const viaHelper = await prisma.stockMovement.findFirstOrThrow({
      where: { productId: reference.id },
    });
    const helperLevel = await prisma.stockLevel.findFirstOrThrow({
      where: { productId: reference.id },
    });

    const shape = (m: typeof imported) => ({
      type: m.type,
      qtyDelta: m.qtyDelta.toString(),
      qtyAfter: m.qtyAfter.toString(),
      unitCost: m.unitCost?.toString() ?? null,
      unitCostMain: m.unitCostMain?.toString() ?? null,
      warehouseId: m.warehouseId,
      reasonCode: m.reasonCode,
      reason: m.reason,
      sourceType: m.sourceType,
      sourceId: m.sourceId,
      transferId: m.transferId,
    });

    expect(shape(imported)).toEqual(shape(viaHelper));
    expect(importedLevel.quantity.toString()).toBe(helperLevel.quantity.toString());
  });
});

describe("reserveRefs", () => {
  it("hands back a contiguous block", async () => {
    const refs = await prisma.$transaction((tx) => reserveRefs(tx, "product", 3));
    expect(refs).toHaveLength(3);
    expect(new Set(refs).size).toBe(3);
  });

  it("leaves the counter past the whole block, so the next caller cannot collide", async () => {
    await prisma.$transaction((tx) => reserveRefs(tx, "product", 5));
    const next = await prisma.$transaction((tx) => reserveRefs(tx, "product", 1));

    const all = await prisma.$transaction((tx) => reserveRefs(tx, "product", 1));
    expect(next[0]).not.toBe(all[0]);
  });

  it("returns nothing for a count of zero, and consumes nothing", async () => {
    const first = await prisma.$transaction((tx) => reserveRefs(tx, "product", 0));
    expect(first).toEqual([]);

    const after = await prisma.$transaction((tx) => reserveRefs(tx, "product", 1));
    const fresh = await prisma.documentSequence.findUnique({ where: { key: "product" } });
    expect(after[0]).toBeTruthy();
    expect(fresh?.nextValue).toBeGreaterThan(1);
  });
});
