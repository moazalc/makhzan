import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { makeValidatedInvoice } from "../helpers/invoice-flow";
import { usdFlow } from "../helpers/reconcile-flow";
import { createProduct } from "@/modules/products/service";
import { productInputSchema } from "@/modules/products/schema";
import { receiveStock } from "@/modules/warehouses/service";
import {
  confirmOrder,
  createInvoiceFromPO,
  createPurchaseOrder,
  deliverInvoice,
  receivePurchaseOrder,
  validateVendorInvoice,
} from "@/modules/invoices/service";
import { runChecks } from "@/lib/reconcile/run";
import { COST_CHECKS } from "@/lib/reconcile/checks";

// ---------------------------------------------------------------------------
// usd-cost replays the whole stock ledger through lib/cost-usd.ts and compares
// the result with every USD cost the live writes stored. A clean flow passes;
// any stored figure the replay does not reproduce is named.
// ---------------------------------------------------------------------------

async function usdCost() {
  const [result] = await runChecks(prisma, COST_CHECKS);
  expect(result!.key).toBe("usd-cost");
  return result!.failures;
}

function productInput(costPriceBase: string) {
  return productInputSchema.parse({
    label: "فلتر",
    forSale: true,
    forPurchase: true,
    currency: "LYD",
    priceLocked: false,
    unit: "PIECE",
    sellPrice: "",
    retailPrice: "",
    costPriceBase,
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

async function setup(typedCost = "") {
  const [party, warehouse, product] = await Promise.all([
    makeThirdParty(),
    makeWarehouse(),
    createProduct(productInput(typedCost)),
  ]);
  return { customerId: party.id, warehouseId: warehouse.id, productId: product.id };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** PO → validated vendor bill → receive everything into the one warehouse. */
async function buy(s: Setup, quantity: string, unitPrice: string) {
  const order = await createPurchaseOrder({
    customerId: s.customerId,
    currency: "LYD",
    discountPct: "0",
    lines: [{ productId: s.productId, description: "Filter", quantity, unitPrice, discountPct: "0", taxRate: "0" }],
  });
  await confirmOrder(order.id);
  const bill = await createInvoiceFromPO(order.id);
  await validateVendorInvoice(bill.id, `V-${order.ref}`);
  return receivePurchaseOrder({
    orderId: order.id,
    lines: [{ productId: s.productId, warehouseId: s.warehouseId, quantity }],
  });
}

async function sell(s: Setup, quantity: number) {
  const { invoice } = await makeValidatedInvoice(s, [{ quantity, unitPrice: 500 }]);
  return deliverInvoice({
    invoiceId: invoice.id,
    lines: [{ productId: s.productId, warehouseId: s.warehouseId, quantity: String(quantity) }],
  });
}

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await prisma.exchangeRate.create({
    data: { currency: "USD", effectiveFrom: new Date("2020-01-01T00:00:00.000Z"), rateToBase: dec("9") },
  });
});

describe("usd-cost", () => {
  it("a flow through receipt, typed cost, sale and delivery passes", async () => {
    // Typed 90 LYD = 10 USD; 5 in by hand at 90 (10 USD, average untouched);
    // 5 received at 180 LYD = 20 USD → average (5×10 + 5×20) / 10 = 15.
    const s = await setup("90");
    await receiveStock({ productId: s.productId, warehouseId: s.warehouseId, quantity: "5", initial: false, unitCost: "90" });
    await buy(s, "5", "180");
    const delivery = await sell(s, 3);

    // The flow really froze USD values, so a pass means something.
    const product = await prisma.product.findUniqueOrThrow({ where: { id: s.productId } });
    expect(product.costPriceUsd!.equals(dec(15))).toBe(true);
    const line = await prisma.deliveryLine.findFirstOrThrow({ where: { deliveryId: delivery.id } });
    expect(line.unitCostUsd!.equals(dec(15))).toBe(true);
    const invLine = await prisma.invoiceLine.findFirstOrThrow({
      where: { productId: s.productId, invoice: { direction: "SALE" } },
    });
    expect(invLine.expectedUnitCostUsd!.equals(dec(15))).toBe(true);

    expect(await usdCost()).toEqual([]);
  });

  it("a one-unit drift on a delivery line fails usd-cost and names it", async () => {
    const s = await setup();
    await buy(s, "5", "180");
    const delivery = await sell(s, 2);
    const line = await prisma.deliveryLine.findFirstOrThrow({ where: { deliveryId: delivery.id } });
    await prisma.$executeRaw`UPDATE "DeliveryLine" SET "unitCostUsd" = "unitCostUsd" + 0.000001 WHERE id = ${line.id}`;

    expect(await usdCost()).toEqual([
      { table: "DeliveryLine", id: line.id, column: "unitCostUsd", stored: "20.000001", expected: "20.000000" },
    ]);
  });

  it("a live write that disagrees with the replay fails usd-cost", async () => {
    // 5 at 20 USD, then the stored average is lost: the second receipt (5 at
    // 40 USD) adopts its own unit cost, where the replay averages to 30.
    const s = await setup();
    await buy(s, "5", "180");
    await prisma.$executeRaw`UPDATE "Product" SET "costPriceUsd" = NULL WHERE id = ${s.productId}`;
    await buy(s, "5", "360");

    expect(await usdCost()).toEqual([
      { table: "Product", id: s.productId, column: "costPriceUsd", stored: "40.000000", expected: "30.000000" },
    ]);
  });

  it("a bank rate never feeds a manual stock-in's expected value", async () => {
    await prisma.exchangeRate.deleteMany();
    await prisma.exchangeRate.create({
      data: { currency: "USD", type: "CASH", effectiveFrom: new Date("2020-01-01T00:00:00.000Z"), rateToBase: dec("7") },
    });
    // A newer BANK row, and a newer CASH row that was corrected away: neither
    // may be the rate a manual stock-in is measured at.
    await prisma.exchangeRate.create({
      data: { currency: "USD", type: "BANK", effectiveFrom: new Date("2021-01-01T00:00:00.000Z"), rateToBase: dec("7.5") },
    });
    const wrong = await prisma.exchangeRate.create({
      data: { currency: "USD", type: "CASH", effectiveFrom: new Date("2022-01-01T00:00:00.000Z"), rateToBase: dec("70") },
    });
    await prisma.exchangeRate.create({
      data: {
        currency: "USD",
        type: "CASH",
        effectiveFrom: new Date("2019-01-01T00:00:00.000Z"),
        rateToBase: dec("6"),
        correctsId: wrong.id,
      },
    });
    const s = await setup();
    const move = await receiveStock({
      productId: s.productId,
      warehouseId: s.warehouseId,
      quantity: "4",
      initial: false,
      unitCost: "70",
    });
    expect(move.unitCostUsd!.equals(dec(10))).toBe(true);
    expect(await usdCost()).toEqual([]);

    // Stored at the bank rate instead, the check still expects the cash one.
    await prisma.$executeRaw`UPDATE "StockMovement" SET "unitCostUsd" = 9.333333 WHERE id = ${move.id}`;
    expect(await usdCost()).toEqual([
      { table: "StockMovement", id: move.id, column: "unitCostUsd", stored: "9.333333", expected: "10.000000" },
    ]);
  });

  it("the full USD flow, credit note and all, passes", async () => {
    await usdFlow();
    expect(await usdCost()).toEqual([]);
  });
});
