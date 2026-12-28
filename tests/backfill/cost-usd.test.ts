import { perMain } from "../helpers/rates";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { fullFlow } from "../helpers/reconcile-flow";
import { createProduct } from "@/modules/products/service";
import { productInputSchema } from "@/modules/products/schema";
import { receiveStock } from "@/modules/warehouses/service";
import { fillCostMain } from "@/lib/backfill/cost-usd";
import { runChecks } from "@/lib/reconcile/run";
import { COST_CHECKS } from "@/lib/reconcile/checks";

// ---------------------------------------------------------------------------
// The cost half of the move onto the main currency gives rows with no cost
// exactly what the replay says the live writes would have frozen, and touches
// nothing already set. The move that runs it is in main-currency.test.ts.
// ---------------------------------------------------------------------------

const COLUMNS: Record<string, string[]> = {
  Product: ["costPriceMain"],
  Receipt: ["rateToMain", "landedRateMain"],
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
    SELECT "productId", "costMain"::text AS "costMain"
    FROM "ProductCostChange" ORDER BY "productId", "costMain"`;
  return out;
}

/** The database as an old client has it: typed costs in dinars, at 9, and nothing else. */
async function wipeCost() {
  await prisma.$executeRaw`UPDATE "Product" SET "costPriceBase" = "costPriceMain" * 9`;
  await prisma.$executeRaw`UPDATE "StockMovement" SET "unitCost" = "unitCostMain" * 9`;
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

const fill = () => prisma.$transaction((tx) => fillCostMain(tx));
const failures = async () => (await runChecks(prisma, COST_CHECKS)).flatMap((c) => c.failures);

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await prisma.currencyRate.create({
    data: { currency: "LYD", effectiveFrom: new Date("2020-01-01T00:00:00.000Z"), rateToMain: perMain("9") },
  });
});

describe("filling in main-currency costs", () => {
  it("reproduces what the live writes froze", async () => {
    await costFlow();
    const before = await snapshot();
    // The flow really froze costs, so equality means something.
    expect((before.Product as { costPriceMain: string | null }[]).some((p) => p.costPriceMain != null)).toBe(true);
    await wipeCost();

    const report = await fill();
    // The typed product was never received: its hand row comes back as a BACKFILL row.
    expect(report.backfillHandRows).toBe(1);
    expect(await prisma.productCostChange.count({ where: { source: "BACKFILL" } })).toBe(1);
    expect(await snapshot()).toEqual(before);
    expect(report.columns["Receipt.rateToMain"]!.filled).toBeGreaterThan(0);
    expect(await failures()).toEqual([]);
  });

  it("running it twice is the same as once", async () => {
    await costFlow();
    await wipeCost();
    await fill();
    const once = await snapshot();

    const again = await fill();
    expect(again.backfillHandRows).toBe(0);
    for (const c of Object.values(again.columns)) expect(c).toEqual({ candidates: 0, filled: 0 });
    expect(await snapshot()).toEqual(once);
  });

  it("never overwrites a value already written", async () => {
    const s = await costFlow();
    await prisma.$executeRaw`UPDATE "Product" SET "costPriceMain" = "costPriceMain" + 1 WHERE id = ${s.productId}`;
    await fill();
    // The wrong value was left alone, for the cost check to name.
    expect(await failures()).toEqual([expect.objectContaining({ id: s.productId, column: "costPriceMain" })]);
  });
});
