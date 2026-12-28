import { summarizeInventory } from "@/modules/reports/summaries";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeProduct, makeWarehouse } from "../helpers/fixtures";
import { runInventory, type InventoryExtra } from "@/modules/warehouses/reports";
import type { ReportParams } from "@/modules/reports/types";
import { resolvePeriod, type PeriodSettings } from "@/lib/reports/period";

// ---------------------------------------------------------------------------
// Stock valuation and dead stock — two lenses on one dataset, because the
// second is only ever read as a follow-up to the first.
//
// The rule that matters here is R3 again, in its other form: a product with no
// recorded cost is not a free product. It is listed with its quantity and NO
// value, and counted, so the reader can see how much of the warehouse the
// valuation actually covers. Multiplying an unknown cost by a real quantity to
// get zero is how a business concludes it is holding nothing.
// ---------------------------------------------------------------------------

const SETTINGS: PeriodSettings = { fiscalYearStartMonth: 1, timezone: "Africa/Tripoli", weekStartDay: 0 };
const on = (day: string) => new Date(`${day}T10:00:00.000Z`);

function params(over: Partial<ReportParams<InventoryExtra>> = {}): ReportParams<InventoryExtra> {
  const period = resolvePeriod(
    { period: "custom", from: "2026-06-01", to: "2026-06-30" },
    SETTINGS,
    on("2026-06-30"),
  );
  return {
    baseCurrency: "LYD",
    measureCurrency: "USD",
    period,
    previous: null,
    compare: "none",
    dimension: { key: "warehouse", label: { en: "Warehouse", ar: "المخزن" }, chart: "pie" },
    filters: {},
    extra: { lens: "value", idleDays: 180 },
    search: new URLSearchParams(),
    q: "",
    ...over,
  };
}

const by = (key: string, over: Partial<ReportParams<InventoryExtra>> = {}) =>
  params({ dimension: { key, label: { en: key, ar: key }, chart: "pie" }, ...over });

async function stock(productId: string, warehouseId: string, quantity: number) {
  return prisma.stockLevel.create({
    data: { productId, warehouseId, quantity: dec(quantity) },
  });
}

const num = (v: string | null) => (v === null ? null : Number(v));

describe("stock valuation", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("values what is on hand at the product's recorded cost", async () => {
    const warehouse = await makeWarehouse();
    const product = await makeProduct({ costPriceBase: dec(25) });
    await stock(product.id, warehouse.id, 40);

    const result = await runInventory(params());

    expect(result.rows).toHaveLength(1);
    expect(num(result.rows[0].quantity)).toBe(40);
    expect(num(result.rows[0].valueBase)).toBe(1000);
  });

  it("lists a product with no recorded cost, with its quantity and no value", async () => {
    // R3, in its other form. An unknown cost is not a free product, and
    // multiplying it out to zero is how a business concludes it is holding
    // nothing.
    const warehouse = await makeWarehouse();
    const known = await makeProduct({ costPriceBase: dec(25), costPriceMain: dec(5) });
    const unknown = await makeProduct();
    await stock(known.id, warehouse.id, 40);
    await stock(unknown.id, warehouse.id, 10);

    const result = await runInventory(by("product"));
    const rows = Object.fromEntries(result.rows.map((r) => [r.id, r]));

    expect(num(rows[unknown.id].quantity)).toBe(10);
    expect(rows[unknown.id].valueBase).toBeNull();
    expect(result.meta.coverage).toEqual({ costed: 1, uncosted: 1 });
  });

  it("blanks a group's value when any product in it has no cost", async () => {
    // Summing only the costed part understates the warehouse, which reads as a
    // smaller holding rather than an incomplete one.
    const warehouse = await makeWarehouse();
    const known = await makeProduct({ costPriceBase: dec(25) });
    const unknown = await makeProduct();
    await stock(known.id, warehouse.id, 40);
    await stock(unknown.id, warehouse.id, 10);

    const result = await runInventory(params());
    expect(result.rows[0].valueBase).toBeNull();
    expect(num(result.rows[0].quantity)).toBe(50);
  });

  it("ignores a product that is not on the shelf", async () => {
    const warehouse = await makeWarehouse();
    const product = await makeProduct({ costPriceBase: dec(25) });
    await stock(product.id, warehouse.id, 0);

    expect((await runInventory(params())).rows).toHaveLength(0);
  });

  it("groups by warehouse", async () => {
    const [a, b] = await Promise.all([makeWarehouse(), makeWarehouse()]);
    const product = await makeProduct({ costPriceBase: dec(10) });
    await stock(product.id, a.id, 5);
    await stock(product.id, b.id, 3);

    const result = await runInventory(params());
    expect(result.rows).toHaveLength(2);
    expect(num(result.totals!.valueBase)).toBe(80);
    // The search box's totals, recomputed from rows, agree with the query's.
    expect(summarizeInventory(result.rows)).toEqual(result.totals);
  });

  it("groups by manufacturer, keeping products without one visible", async () => {
    const warehouse = await makeWarehouse();
    const maker = await prisma.manufacturer.create({ data: { name: "بوش", nameEn: "Bosch" } });
    const branded = await makeProduct({
      costPriceBase: dec(10),
      manufacturer: { connect: { id: maker.id } },
    });
    const orphan = await makeProduct({ costPriceBase: dec(5) });
    await stock(branded.id, warehouse.id, 10);
    await stock(orphan.id, warehouse.id, 4);

    const result = await runInventory(by("manufacturer"));
    expect(result.rows).toHaveLength(2);
    expect(num(result.totals!.valueBase)).toBe(120);
  });

  it("ranks by value so the reader starts where the money is", async () => {
    const [a, b] = await Promise.all([makeWarehouse(), makeWarehouse()]);
    const product = await makeProduct({ costPriceBase: dec(10), costPriceMain: dec(2) });
    await stock(product.id, a.id, 2);
    await stock(product.id, b.id, 9);

    const result = await runInventory(params());
    expect(num(result.rows[0].valueBase)).toBe(90);
  });
});

describe("dead stock", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  const dead = (idleDays = 180) =>
    by("product", { extra: { lens: "dead", idleDays } });

  async function sold(productId: string, warehouseId: string, day: string) {
    await prisma.stockMovement.create({
      data: {
        productId,
        warehouseId,
        type: "SALE_OUT",
        qtyDelta: dec(-1),
        qtyAfter: dec(1),
        createdAt: on(day),
      },
    });
  }

  it("lists stock that has not sold within the idle window", async () => {
    const warehouse = await makeWarehouse();
    const product = await makeProduct({ costPriceBase: dec(50) });
    await stock(product.id, warehouse.id, 20);
    await sold(product.id, warehouse.id, "2025-01-10");

    const result = await runInventory(dead());
    expect(result.rows).toHaveLength(1);
    expect(num(result.rows[0].valueBase)).toBe(1000);
    // The number that makes the row actionable.
    expect(result.rows[0].daysSinceSale).toBeGreaterThan(180);
  });

  it("excludes stock that sold inside the window", async () => {
    const warehouse = await makeWarehouse();
    const product = await makeProduct({ costPriceBase: dec(50) });
    await stock(product.id, warehouse.id, 20);
    await sold(product.id, warehouse.id, "2026-06-01");

    expect((await runInventory(dead())).rows).toHaveLength(0);
  });

  it("counts stock that has NEVER sold as dead", async () => {
    // The most important row on the report, and the easiest to lose: a product
    // with no sale movement at all has no "last sold" date to compare, so a
    // naive join drops it entirely.
    const warehouse = await makeWarehouse();
    const product = await makeProduct({ costPriceBase: dec(50) });
    await stock(product.id, warehouse.id, 20);

    const result = await runInventory(dead());
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].daysSinceSale).toBeNull();
  });

  it("respects a shorter idle window", async () => {
    const warehouse = await makeWarehouse();
    const product = await makeProduct({ costPriceBase: dec(50) });
    await stock(product.id, warehouse.id, 20);
    await sold(product.id, warehouse.id, "2026-05-01");

    // 60 days idle: not dead at 180, dead at 30.
    expect((await runInventory(dead(180))).rows).toHaveLength(0);
    expect((await runInventory(dead(30))).rows).toHaveLength(1);
  });

  it("ranks by value at risk, which is the order anyone would act in", async () => {
    const warehouse = await makeWarehouse();
    const cheap = await makeProduct({ costPriceBase: dec(1), costPriceMain: dec(0.2) });
    const dear = await makeProduct({ costPriceBase: dec(100), costPriceMain: dec(20) });
    await stock(cheap.id, warehouse.id, 50);
    await stock(dear.id, warehouse.id, 50);

    const result = await runInventory(dead());
    expect(num(result.rows[0].valueBase)).toBe(5000);
  });

  it("still lists dead stock whose value is unknown", async () => {
    // Uncosted dead stock is still dead. Dropping it would hide the shelf that
    // has never been counted from the report about shelves nobody touches.
    const warehouse = await makeWarehouse();
    const product = await makeProduct();
    await stock(product.id, warehouse.id, 20);

    const result = await runInventory(dead());
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].valueBase).toBeNull();
    expect(num(result.rows[0].quantity)).toBe(20);
  });
});

describe("stock value in dollars", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("stock is valued at USD cost", async () => {
    const warehouse = await makeWarehouse();
    const product = await makeProduct({ costPriceBase: dec(70), costPriceMain: dec(10) });
    await stock(product.id, warehouse.id, 10);

    const result = await runInventory(params());

    expect(result.rows[0].valueBase).toBe("700");
    expect(result.rows[0].valueMain).toBe("100");
  });

  it("no USD cost means unknown value", async () => {
    const warehouse = await makeWarehouse();
    const known = await makeProduct({ costPriceBase: dec(70), costPriceMain: dec(10) });
    const unknown = await makeProduct({ costPriceBase: dec(50), costPriceMain: null });
    await stock(known.id, warehouse.id, 10);
    await stock(unknown.id, warehouse.id, 10);

    const result = await runInventory(by("product"));
    const rows = Object.fromEntries(result.rows.map((r) => [r.id, r]));

    expect(rows[unknown.id].valueMain).toBeNull();
    expect(rows[unknown.id].valueBase).toBe("500");
    expect(rows[known.id].valueMain).toBe("100");
    expect(result.totals?.valueMain).toBeNull();
    expect(result.totals?.valueBase).toBe("1200");
  });

  it("summarize uses dollar values", () => {
    const row = (valueMain: string | null) => ({
      id: "x",
      label: "x",
      quantity: "1",
      valueBase: "1",
      valueMain,
      daysSinceSale: null,
      products: 1,
    });
    expect(summarizeInventory([row("100"), row("20.5")])?.valueMain).toBe("120.5");
    expect(summarizeInventory([row("100"), row(null)])?.valueMain).toBeNull();
  });
});

describe("stock value in dollars: coverage and ranking", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("a dinar-only product is counted as uncosted", async () => {
    const warehouse = await makeWarehouse();
    const costed = await makeProduct({ costPriceBase: dec(70), costPriceMain: dec(10) });
    const dinarOnly = await makeProduct({ costPriceBase: dec(50), costPriceMain: null });
    await stock(costed.id, warehouse.id, 1);
    await stock(dinarOnly.id, warehouse.id, 1);

    const result = await runInventory(by("product"));

    expect(result.meta.coverage).toEqual({ costed: 1, uncosted: 1 });
  });

  it("ranks by dollar value, not dinar value", async () => {
    const warehouse = await makeWarehouse();
    const cheapInDinars = await makeProduct({ costPriceBase: dec(1), costPriceMain: dec(100) });
    const dearInDinars = await makeProduct({ costPriceBase: dec(1000), costPriceMain: dec(2) });
    await stock(cheapInDinars.id, warehouse.id, 1);
    await stock(dearInDinars.id, warehouse.id, 1);

    const result = await runInventory(by("product"));

    expect(result.rows.map((r) => r.id)).toEqual([cheapInDinars.id, dearInDinars.id]);
  });

  it("rows with unknown dollar value sort last", async () => {
    const warehouse = await makeWarehouse();
    const unknown = await makeProduct({ costPriceBase: dec(5000), costPriceMain: null });
    const known = await makeProduct({ costPriceBase: dec(1), costPriceMain: dec(1) });
    await stock(unknown.id, warehouse.id, 1);
    await stock(known.id, warehouse.id, 1);

    const result = await runInventory(by("product"));

    expect(result.rows.map((r) => r.id)).toEqual([known.id, unknown.id]);
    expect(result.rows[1].valueMain).toBeNull();
  });
});
