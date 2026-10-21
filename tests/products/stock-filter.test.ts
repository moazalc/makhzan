import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { confirmOrder, createOrder } from "@/modules/invoices/service";
import { listProducts } from "@/modules/products/service";

// The products list's "Stock" filter and sort by available quantity.
// "Available" is the column's own figure: on hand in every warehouse, less
// what confirmed sale orders are holding.

const base = { page: 1, pageSize: 50, q: "", sort: null };

describe("products — stock filter and sort", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  async function seed() {
    const [w1, w2] = await Promise.all([makeWarehouse(), makeWarehouse()]);
    const stock = async (productId: string, warehouseId: string, qty: number) =>
      prisma.stockLevel.create({ data: { productId, warehouseId, quantity: dec(qty) } });

    // plenty: 5 + 5 = 10, min 2 max 8 → in stock, OVER maximum
    const plenty = await makeProduct({ ref: "PLENTY", minStock: dec(2), maxStock: dec(8) });
    await stock(plenty.id, w1.id, 5);
    await stock(plenty.id, w2.id, 5);
    // low: 3, min 5 → in stock, LOW
    const low = await makeProduct({ ref: "LOW", minStock: dec(5) });
    await stock(low.id, w1.id, 3);
    // none: no stock at all → OUT
    const none = await makeProduct({ ref: "NONE" });
    // held: 4 on hand, all 4 held by a confirmed order → OUT
    const held = await makeProduct({ ref: "HELD" });
    await stock(held.id, w1.id, 4);
    const customer = await makeThirdParty();
    const order = await createOrder({
      customerId: customer.id,
      currency: "LYD",
      discountPct: "0",
      lines: [{ productId: held.id, description: "x", quantity: "4", unitPrice: "1", discountPct: "0", taxRate: "0" }],
    });
    await confirmOrder(order.id);
    return { plenty, low, none, held };
  }

  const refs = async (over: object) =>
    (await listProducts({ ...base, ...over })).rows.map((r) => r.ref).sort();

  it("in stock: something available", async () => {
    await seed();
    expect(await refs({ stock: "in" })).toEqual(["LOW", "PLENTY"]);
  });

  it("out of stock: nothing available, reserved stock included", async () => {
    await seed();
    expect(await refs({ stock: "out" })).toEqual(["HELD", "NONE"]);
  });

  it("low: below the product's minimum", async () => {
    await seed();
    expect(await refs({ stock: "low" })).toEqual(["LOW"]);
  });

  it("over maximum: above the product's maximum", async () => {
    await seed();
    expect(await refs({ stock: "over" })).toEqual(["PLENTY"]);
  });

  it("sorts by available quantity, across pages", async () => {
    await seed();
    const asc = await listProducts({ ...base, sort: { field: "available", dir: "asc" } });
    expect(asc.rows.map((r) => r.ref)).toEqual(["HELD", "NONE", "LOW", "PLENTY"]);
    const page2 = await listProducts({ ...base, pageSize: 2, page: 2, sort: { field: "available", dir: "desc" } });
    expect(page2.rows.map((r) => r.ref)).toEqual(["HELD", "NONE"]);
    expect(page2.total).toBe(4);
  });
});
