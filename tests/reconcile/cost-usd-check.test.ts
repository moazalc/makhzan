import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { makeValidatedInvoice } from "../helpers/invoice-flow";
import { usdFlow } from "../helpers/reconcile-flow";
import { lateOrder, rate10 } from "../helpers/late-landed";
import { createProduct } from "@/modules/products/service";
import { productInputSchema } from "@/modules/products/schema";
import { adjustStock, receiveStock } from "@/modules/warehouses/service";
import {
  confirmOrder,
  createCreditNote,
  createInvoiceFromPO,
  createPurchaseOrder,
  deliverInvoice,
  receivePurchaseOrder,
  validateCreditNote,
  validateVendorInvoice,
} from "@/modules/invoices/service";
import { correctExchangeRate, recordExchangeRate } from "@/modules/money/service";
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

/** A purchase return: a credit note on the vendor bill that sends stock back out. */
async function returnToVendor(s: Setup, billId: string, quantity: string) {
  const line = await prisma.invoiceLine.findFirstOrThrow({ where: { invoiceId: billId } });
  const note = await createCreditNote({
    invoiceId: billId,
    returnToStock: true,
    lines: [{ invoiceLineId: line.id, quantity, warehouseId: s.warehouseId }],
  });
  await validateCreditNote(note.id, { returnToStock: true, warehouseId: s.warehouseId });
}

async function sell(s: Setup, quantity: number) {
  const { invoice } = await makeValidatedInvoice(s, [{ quantity, unitPrice: 500 }]);
  return deliverInvoice({
    invoiceId: invoice.id,
    lines: [{ productId: s.productId, warehouseId: s.warehouseId, quantity: String(quantity) }],
  });
}

let cashRateId: string;

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  const cash = await prisma.exchangeRate.create({
    data: { currency: "USD", effectiveFrom: new Date("2020-01-01T00:00:00.000Z"), rateToBase: dec("9") },
  });
  cashRateId = cash.id;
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
    // A correction takes the corrected row's moment (correctExchangeRate).
    const right = await prisma.exchangeRate.create({
      data: {
        currency: "USD",
        type: "CASH",
        effectiveFrom: wrong.effectiveFrom,
        rateToBase: dec("7"),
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

    // Correcting the rate it was measured at, afterwards, changes nothing: the
    // movement is judged by the rates that existed when it was written.
    await correctExchangeRate({ id: right.id, rateToBase: "8", note: "Typo" });
    expect(await usdCost()).toEqual([]);

    // Stored at the bank rate instead, the check still expects the cash one.
    await prisma.$executeRaw`UPDATE "StockMovement" SET "unitCostUsd" = 9.333333 WHERE id = ${move.id}`;
    expect(await usdCost()).toEqual([
      { table: "StockMovement", id: move.id, column: "unitCostUsd", stored: "9.333333", expected: "10.000000" },
    ]);
  });

  it("a rate correction after a receipt does not fail usd-cost", async () => {
    // Received at the invoice's usdRate 9 (180 LYD = 20 USD). Correcting that
    // rate re-measures the invoice, but the receipt keeps what it saw.
    const s = await setup();
    const receipt = await buy(s, "5", "180");
    await correctExchangeRate({ id: cashRateId, rateToBase: "10", note: "Typo" });
    const bill = await prisma.invoice.findFirstOrThrow({ where: { direction: "PURCHASE" } });
    expect(bill.usdRate!.equals(dec(10))).toBe(true);
    const line = await prisma.receiptLine.findFirstOrThrow({ where: { receiptId: receipt.id } });
    expect(line.unitCostUsd!.equals(dec(20))).toBe(true);

    expect(await usdCost()).toEqual([]);
  });

  it("a back-dated rate entered after a manual stock-in does not fail usd-cost", async () => {
    // Measured at 9 (90 LYD = 10 USD). A missed day entered afterwards starts
    // at that day's beginning — before the movement — but did not exist then.
    const s = await setup();
    const move = await receiveStock({
      productId: s.productId,
      warehouseId: s.warehouseId,
      quantity: "2",
      initial: false,
      unitCost: "90",
    });
    expect(move.unitCostUsd!.equals(dec(10))).toBe(true);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await recordExchangeRate({ currency: "USD", effectiveFrom: yesterday, rateToBase: "10" });
    const backdated = await prisma.exchangeRate.findFirstOrThrow({ where: { rateToBase: dec(10) } });
    expect(backdated.effectiveFrom.getTime()).toBeLessThan(move.createdAt.getTime());

    expect(await usdCost()).toEqual([]);
  });

  it("a receipt from before 1b (no frozen usdRate) is costed from its invoice", async () => {
    const s = await setup();
    const receipt = await buy(s, "5", "180");
    await prisma.$executeRaw`UPDATE "Receipt" SET "usdRate" = NULL, "landedRateUsd" = NULL WHERE id = ${receipt.id}`;
    expect(await usdCost()).toEqual([]);
  });

  it("the full USD flow, credit note and all, passes", async () => {
    await usdFlow();
    expect(await usdCost()).toEqual([]);
  });

  it("a purchase return between two receipts keeps live equal to the replay", async () => {
    const s = await setup();
    const first = await buy(s, "10", "180");
    const bill = await prisma.invoice.findFirstOrThrow({ where: { direction: "PURCHASE" }, orderBy: { createdAt: "asc" } });
    expect(first).toBeTruthy();
    await returnToVendor(s, bill.id, "4");
    await buy(s, "6", "270");
    expect(await usdCost()).toEqual([]);
  });

  it("stock that falls to zero and is received again passes", async () => {
    const s = await setup();
    await buy(s, "5", "180");
    await sell(s, 5);
    await buy(s, "3", "270");
    expect(await usdCost()).toEqual([]);
  });

  it("a stock correction that records the product cost passes", async () => {
    const s = await setup();
    await buy(s, "5", "180");
    await adjustStock({
      productId: s.productId, warehouseId: s.warehouseId, direction: "DECREASE", quantity: "2",
      reasonCode: "DAMAGE", reason: "Broken",
    });
    const move = await prisma.stockMovement.findFirstOrThrow({ where: { type: "ADJUSTMENT" } });
    expect(move.unitCostUsd).not.toBeNull();
    expect(await usdCost()).toEqual([]);
  });

  it("usd-cost replay matches costPriceUsd after a late cost, including a delete", async () => {
    await rate10();
    const s = await lateOrder();
    const cost = async () => (await prisma.product.findUniqueOrThrow({ where: { id: s.productId } })).costPriceUsd!.toFixed(2);
    await s.receive("10");
    await s.sell(6);
    const lc = await s.landed("100");
    expect(await cost()).toBe("20.00");
    expect(await usdCost()).toEqual([]);

    await s.sell(2);
    await s.edit(lc.id, "150");
    // 2 on hand of 10: $10 of the $50 to stock, $5 a unit.
    expect(await cost()).toBe("25.00");
    expect(await usdCost()).toEqual([]);

    await s.remove(lc.id);
    expect(await cost()).toBe("10.00");
    expect(await usdCost()).toEqual([]);
  });

  it("usd-cost replay matches a partly received order costed late, then completed", async () => {
    await rate10();
    const s = await lateOrder();
    await s.receive("4");
    await s.landed("100");
    await s.receive("6");
    const product = await prisma.product.findUniqueOrThrow({ where: { id: s.productId } });
    expect(product.costPriceUsd!.toFixed(2)).toBe("20.00");
    expect(await usdCost()).toEqual([]);
  });
});
