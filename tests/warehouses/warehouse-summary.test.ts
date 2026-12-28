import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeProduct, makeWarehouse } from "../helpers/fixtures";
import { getWarehouseStockSummary, listStockLevels } from "@/modules/warehouses/service";

// ---------------------------------------------------------------------------
// The warehouse page's tiles and stock chips (2026-09-22 redesign).
//
//   1. Stock value is quantity x average cost, and a part with no cost is
//      COUNTED rather than silently valued at zero.
//   2. "Below minimum" is the reorder question — the part's total across every
//      warehouse under its minimum — asked of the parts this warehouse holds.
//   3. "Out here" is none left on THIS shelf.
// ---------------------------------------------------------------------------

const page = { page: 1, pageSize: 50, q: "", sort: null };

describe("warehouse summary", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("values the stock, counts the uncosted, and finds what needs reordering", async () => {
    const [here, there] = await Promise.all([makeWarehouse(), makeWarehouse()]);
    const [split, plenty, uncosted, empty, elsewhere] = await Promise.all([
      makeProduct({ minStock: dec(10), costPriceBase: dec(5), costPriceMain: dec(5) }), // 3 here + 4 there = 7 < 10
      makeProduct({ minStock: dec(5), costPriceBase: dec(2), costPriceMain: dec(2) }), // 20 here
      makeProduct({ costPriceBase: dec(40), costPriceMain: null }), // 2 here, dinar cost only
      makeProduct({ minStock: dec(1), costPriceBase: dec(9) }), // 0 here
      makeProduct({ minStock: dec(10), costPriceBase: dec(1) }), // low, but held only there
    ]);
    const level = (productId: string, warehouseId: string, quantity: number) =>
      prisma.stockLevel.create({ data: { productId, warehouseId, quantity: dec(quantity) } });
    await Promise.all([
      level(split.id, here.id, 3),
      level(split.id, there.id, 4),
      level(plenty.id, here.id, 20),
      level(uncosted.id, here.id, 2),
      level(empty.id, here.id, 0),
      level(elsewhere.id, there.id, 1),
    ]);
    await prisma.stockMovement.create({
      data: {
        productId: plenty.id,
        warehouseId: here.id,
        type: "PURCHASE_IN",
        qtyDelta: dec(20),
        qtyAfter: dec(20),
      },
    });

    const summary = await getWarehouseStockSummary(here.id);

    expect(Number(summary.totalCost)).toBe(3 * 5 + 20 * 2); // dollars; the part with no USD cost adds nothing…
    expect(summary.uncosted).toBe(1); // …and says so
    expect(summary.productCount).toBe(3);
    // `empty` is below its minimum of 1 too — 0 in total — and out here.
    expect(summary.belowMin).toBe(2);
    expect(summary.outHere).toBe(1);
    expect(summary.lastMovement?.product.id).toBe(plenty.id);

    const low = await listStockLevels({ ...page, warehouseId: here.id, state: "low" });
    expect(low.rows.map((r) => r.product.id).sort()).toEqual([split.id, empty.id].sort());

    const out = await listStockLevels({ ...page, warehouseId: here.id, state: "out" });
    expect(out.rows.map((r) => r.product.id)).toEqual([empty.id]);
  });
});
