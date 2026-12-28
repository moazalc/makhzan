import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { fullFlow } from "../helpers/reconcile-flow";
import { makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { confirmOrder, createInvoiceFromPO, createPurchaseOrder, receivePurchaseOrder, validateVendorInvoice } from "@/modules/invoices/service";
import { createProduct } from "@/modules/products/service";
import { productInputSchema } from "@/modules/products/schema";
import { receiveStock } from "@/modules/warehouses/service";
import { backfillCostMain } from "@/lib/backfill/cost-usd";
import { runChecks } from "@/lib/reconcile/run";
import { COST_CHECKS } from "@/lib/reconcile/checks";

// ---------------------------------------------------------------------------
// The USD cost backfill gives rows written before 1b exactly what the replay
// says the live writes would have frozen, touches nothing already set, and
// commits only when the 1a checks pass going in and the cost check comes out.
// ---------------------------------------------------------------------------

const COLUMNS: Record<string, string[]> = {
  Product: ["costPriceMain"],
  Receipt: ["usdRate", "landedRateMain"],
  ReceiptLine: ["unitCostMain"],
  StockMovement: ["unitCostMain"],
  DeliveryLine: ["unitCostMain"],
  InvoiceLine: ["expectedUnitCostMain"],
};

async function snapshot() {
  const out: Record<string, unknown> = {};
  for (const [table, columns] of Object.entries(COLUMNS)) {
    const select = columns.map((c) => `"${c}"::text AS "${c}"`).join(", ");
    out[table] = await prisma.$queryRawUnsafe(`SELECT "id", ${select} FROM "${table}" ORDER BY "id"`);
  }
  // Hand rows, apart from who wrote them and when.
  out.hands = await prisma.$queryRaw`
    SELECT "productId", "costBase"::text AS "costBase", "usdRate"::text AS "usdRate", "costMain"::text AS "costMain"
    FROM "ProductCostChange" ORDER BY "productId", "costMain"`;
  return out;
}

/** What production looks like just after the 1b migration: every new column unset, no hand rows. */
async function wipeCost() {
  for (const [table, columns] of Object.entries(COLUMNS)) {
    await prisma.$executeRawUnsafe(`UPDATE "${table}" SET ${columns.map((c) => `"${c}" = NULL`).join(", ")}`);
  }
  await prisma.$executeRaw`DELETE FROM "ProductCostChange"`;
}

function productInput(costPriceMain: string) {
  return productInputSchema.parse({
    label: "فلتر",
    forSale: true,
    forPurchase: true,
    currency: "LYD",
    priceLocked: false,
    unit: "PIECE",
    sellPrice: "",
    retailPrice: "",
    costPriceMain,
    bulkMarginPct: "",
    retailMarginPct: "",
    taxRate: "",
    minStock: "",
    maxStock: "",
    size: "",
    volume: "",
    weight: "",
    area: "",
  });
}

/** The full purchase and sale flow, plus a typed-cost product never received on a purchase receipt. */
async function costFlow() {
  const setup = await fullFlow();
  const typed = await createProduct(productInput("10"));
  await receiveStock({ productId: typed.id, warehouseId: setup.warehouseId, quantity: "5", initial: false, unitCost: "10" });
  return { ...setup, typedId: typed.id };
}

const columnOf = (report: Awaited<ReturnType<typeof backfillCostMain>>, key: string) => report.columns[key]!;

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await prisma.exchangeRate.create({
    data: { currency: "USD", effectiveFrom: new Date("2020-01-01T00:00:00.000Z"), rateToBase: dec("9") },
  });
});

describe("USD cost backfill", () => {
  it("reproduces what the live writes froze", async () => {
    await costFlow();
    const before = await snapshot();
    // The flow really froze costs, so equality means something.
    expect((before.Product as { costPriceMain: string | null }[]).some((p) => p.costPriceMain != null)).toBe(true);
    await wipeCost();

    const report = await backfillCostMain(prisma, { apply: true });
    expect(report.refused).toBe(false);
    expect(report.applied).toBe(true);
    expect(report.checks.every((c) => c.ok)).toBe(true);
    // The typed product was never received: its hand row comes back as a BACKFILL row.
    expect(report.backfillHandRows).toBe(1);
    expect(await prisma.productCostChange.count({ where: { source: "BACKFILL" } })).toBe(1);
    expect(await snapshot()).toEqual(before);
    expect(columnOf(report, "Receipt.usdRate").filled).toBeGreaterThan(0);
    expect(await runChecks(prisma, COST_CHECKS)).toEqual([expect.objectContaining({ ok: true })]);
  });

  it("a dry run changes nothing and reports what apply would do", async () => {
    await costFlow();
    await wipeCost();
    const wiped = await snapshot();

    const report = await backfillCostMain(prisma, { apply: false });
    expect(report.applied).toBe(false);
    expect(report.refused).toBe(false);
    expect(report.checks.every((c) => c.ok)).toBe(true);
    expect(columnOf(report, "ReceiptLine.unitCostMain").filled).toBeGreaterThan(0);
    expect(report.backfillHandRows).toBe(1);
    expect(await snapshot()).toEqual(wiped);
  });

  it("running it twice is the same as once", async () => {
    await costFlow();
    await wipeCost();
    await backfillCostMain(prisma, { apply: true });
    const once = await snapshot();

    const again = await backfillCostMain(prisma, { apply: true });
    expect(again.applied).toBe(true);
    expect(again.backfillHandRows).toBe(0);
    for (const c of Object.values(again.columns)) expect(c).toEqual({ candidates: 0, filled: 0 });
    expect(await snapshot()).toEqual(once);
  });

  it("never overwrites a value already written", async () => {
    const s = await costFlow();
    await prisma.$executeRaw`UPDATE "Product" SET "costPriceMain" = "costPriceMain" + 1 WHERE id = ${s.productId}`;

    const report = await backfillCostMain(prisma, { apply: true });
    // The wrong value was left alone, so the cost check fails and nothing commits.
    expect(report.applied).toBe(false);
    expect(report.checks.find((c) => c.key === "usd-cost")!.failures).toEqual([
      expect.objectContaining({ id: s.productId, column: "costPriceMain" }),
    ]);
  });

  it("refuses when the 1a USD checks fail", async () => {
    const s = await costFlow();
    await prisma.$executeRaw`UPDATE "AccountTransaction" SET "amountDeltaMain" = "amountDeltaMain" + 1 WHERE id = (SELECT id FROM "AccountTransaction" WHERE "amountDeltaMain" IS NOT NULL LIMIT 1)`;
    await prisma.$executeRaw`UPDATE "Product" SET "costPriceMain" = NULL WHERE id = ${s.productId}`;

    const report = await backfillCostMain(prisma, { apply: true });
    expect(report.refused).toBe(true);
    expect(report.applied).toBe(false);
    expect(report.checks.some((c) => !c.ok)).toBe(true);
    // Nothing was filled.
    expect((await prisma.product.findUniqueOrThrow({ where: { id: s.productId } })).costPriceMain).toBeNull();
  });

  it("refuses when a stock level has drifted from its movements", async () => {
    const s = await costFlow();
    await prisma.$executeRaw`UPDATE "StockLevel" SET "quantity" = "quantity" + 1 WHERE "productId" = ${s.productId}`;
    await prisma.$executeRaw`UPDATE "Product" SET "costPriceMain" = NULL WHERE id = ${s.productId}`;

    const report = await backfillCostMain(prisma, { apply: true });
    expect(report.refused).toBe(true);
    expect(report.applied).toBe(false);
    expect(report.checks.find((c) => c.key === "stock-level")!.ok).toBe(false);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: s.productId } })).costPriceMain).toBeNull();
  });

  it("lists products more than 10% apart, without blocking", async () => {
    const s = await costFlow();
    // The typed product costs 90 LYD = 10 USD; today's 9 puts it back at 90.
    // 108 on file is 16.7% off; the received product stays in step.
    await prisma.$executeRaw`UPDATE "Product" SET "costPriceBase" = 108 WHERE id = ${s.typedId}`;

    const report = await backfillCostMain(prisma, { apply: true });
    expect(report.applied).toBe(true);
    expect(report.review.map((r) => r.productId)).toContain(s.typedId);
    const row = report.review.find((r) => r.productId === s.typedId)!;
    expect(row).toMatchObject({ costPriceBase: "108.00", costPriceMain: "10.000000", cashRate: "9.000000", asLyd: "90.00", diffPct: "16.67" });
    expect(report.review.find((r) => r.productId === s.productId)).toBeUndefined();
  });

  it("leaves a legacy receipt's rates alone when its exchangeRate is not the invoice's", async () => {
    // A USD purchase at 9: 20 USD a unit. Receipts from before the money_costing
    // migration store exchangeRate 1 (the column default), never the invoice's.
    const [vendor, warehouse, product] = await Promise.all([
      makeThirdParty(),
      makeWarehouse(),
      createProduct(productInput("")),
    ]);
    const order = await createPurchaseOrder({
      customerId: vendor.id,
      currency: "USD",
      discountPct: "0",
      lines: [{ productId: product.id, description: "Filter", quantity: "5", unitPrice: "20", discountPct: "0", taxRate: "0" }],
    });
    await confirmOrder(order.id);
    const bill = await createInvoiceFromPO(order.id);
    await validateVendorInvoice(bill.id, "V-LEG");
    const receipt = await receivePurchaseOrder({
      orderId: order.id,
      lines: [{ productId: product.id, warehouseId: warehouse.id, quantity: "5" }],
    });
    await wipeCost();
    await prisma.$executeRaw`UPDATE "Receipt" SET "exchangeRate" = 1 WHERE id = ${receipt.id}`;

    const report = await backfillCostMain(prisma, { apply: true });
    expect(report.applied).toBe(true);
    expect(report.checks.every((c) => c.ok)).toBe(true);
    const after = await prisma.receipt.findUniqueOrThrow({ where: { id: receipt.id } });
    expect(after.usdRate).toBeNull();
    expect(after.exchangeRate.toString()).toBe("1");
    const line = await prisma.receiptLine.findFirstOrThrow({ where: { receiptId: receipt.id } });
    expect(line.unitCostMain!.equals(dec(20))).toBe(true);
    expect(report.receiptRatesSkipped).toEqual([
      { id: receipt.id, ref: receipt.ref, receiptRate: "1.000000", invoiceRate: "9.000000" },
    ]);
  });
});
