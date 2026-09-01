import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { makeValidatedInvoice } from "../helpers/invoice-flow";
import {
  confirmOrder,
  createInvoiceFromPO,
  createPurchaseOrder,
  deliverInvoice,
  getOrderReceivables,
  receivePurchaseOrder,
  validateVendorInvoice,
} from "@/modules/invoices/service";

// ---------------------------------------------------------------------------
// Cost of goods SOLD is captured on the movement, at the moment of sale.
//
// The gap this closes: `receivePurchaseOrder` has always written the landed
// unit cost onto every PURCHASE_IN, but `deliverInvoice` wrote SALE_OUT rows
// with no cost at all. So the only cost available when asking "what did we make
// on invoice X?" was whatever `Product.costPriceBase` said TODAY — a moving
// weighted average that every receipt since has stirred again. The margin on a
// sale made in January was therefore reported against a cost that did not exist
// until March, and moved again every time a container landed.
//
// A cost frozen onto the movement is the only version of that number that stays
// true, which is the same reasoning that froze the base value of every
// transaction in Phase 3.5.
// ---------------------------------------------------------------------------

const on = (day: string) => new Date(`${day}T00:00:00.000Z`);

async function setup() {
  const [vendor, customer, product, warehouse] = await Promise.all([
    makeThirdParty(),
    makeThirdParty(),
    makeProduct(),
    makeWarehouse(),
  ]);
  return {
    vendorId: vendor.id,
    customerId: customer.id,
    productId: product.id,
    warehouseId: warehouse.id,
  };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** Buy `quantity` at `unitPrice` and receive them — the only way stock gets a cost. */
async function buyAndReceive(
  s: Setup,
  { currency, unitPrice, quantity }: { currency: "LYD" | "USD"; unitPrice: string; quantity: string },
) {
  const order = await createPurchaseOrder({
    customerId: s.vendorId,
    currency,
    discountPct: "0",
    lines: [
      {
        productId: s.productId,
        description: "Filter",
        quantity,
        unitPrice,
        discountPct: "0",
        taxRate: "0",
      },
    ],
  });
  await confirmOrder(order.id);
  const invoice = await createInvoiceFromPO(order.id);
  await validateVendorInvoice(invoice.id, `V-${order.ref}`);

  const outstanding = (await getOrderReceivables(order.id)).filter((r) => Number(r.remaining) > 0);
  await receivePurchaseOrder({
    orderId: order.id,
    lines: outstanding.map((r) => ({
      productId: r.productId,
      warehouseId: s.warehouseId,
      quantity: r.remaining,
    })),
  });
  return order;
}

/** Sell `quantity` at `unitPrice` and deliver it out of the warehouse. */
async function sellAndDeliver(s: Setup, quantity: number, unitPrice: number) {
  const { invoice } = await makeValidatedInvoice(s, [{ quantity, unitPrice }]);
  await deliverInvoice({
    invoiceId: invoice.id,
    lines: [{ productId: s.productId, warehouseId: s.warehouseId, quantity: String(quantity) }],
  });
  return invoice;
}

const saleMovements = (productId: string) =>
  prisma.stockMovement.findMany({
    where: { productId, type: "SALE_OUT" },
    orderBy: { createdAt: "asc" },
  });

describe("cost of goods sold is frozen onto the sale movement", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
    await prisma.exchangeRate.create({
      data: { currency: "USD", effectiveFrom: on("2020-01-01"), rateToBase: dec("9") },
    });
  });

  it("records the product's base cost on the SALE_OUT movement", async () => {
    const s = await setup();
    await buyAndReceive(s, { currency: "LYD", unitPrice: "100", quantity: "50" });

    await sellAndDeliver(s, 10, 150);

    const [movement] = await saleMovements(s.productId);
    expect(movement.qtyDelta.equals(dec(-10))).toBe(true);
    // 100 LYD in, so 100 LYD is what left — not null, which is what it was.
    expect(movement.unitCost).not.toBeNull();
    expect(movement.unitCost!.equals(dec(100))).toBe(true);
  });

  it("converts a USD purchase to base before it reaches the sale", async () => {
    const s = await setup();
    // $10 at rate 9 → 90 LYD landed (no freight on this one).
    await buyAndReceive(s, { currency: "USD", unitPrice: "10", quantity: "50" });

    await sellAndDeliver(s, 5, 150);

    const [movement] = await saleMovements(s.productId);
    // 90, not 10: the movement is base, like every other measurement.
    expect(movement.unitCost!.equals(dec(90))).toBe(true);
  });

  it("a later receipt does not restate the cost of an earlier sale", async () => {
    const s = await setup();
    await buyAndReceive(s, { currency: "LYD", unitPrice: "100", quantity: "100" });

    // Sold while the part cost 100.
    await sellAndDeliver(s, 10, 150);

    // A second container lands dearer, re-averaging the product's cost:
    // 90 on hand at 100 + 100 at 130 → 115.79.
    await buyAndReceive(s, { currency: "LYD", unitPrice: "130", quantity: "100" });
    const product = await prisma.product.findUniqueOrThrow({ where: { id: s.productId } });
    expect(product.costPriceBase!.equals(dec("115.79"))).toBe(true);

    // The January sale still cost what it cost. THIS is the assertion the whole
    // fix exists for: before it, the only readable cost was the 115.79 above,
    // and the margin on that sale changed every time a container landed.
    const [movement] = await saleMovements(s.productId);
    expect(movement.unitCost!.equals(dec(100))).toBe(true);

    // And a sale made now takes the NEW average, so the two are distinguishable.
    await sellAndDeliver(s, 10, 200);
    const movements = await saleMovements(s.productId);
    expect(movements).toHaveLength(2);
    expect(movements[1].unitCost!.equals(dec("115.79"))).toBe(true);
  });

  it("leaves the cost null for a product that has never been purchased", async () => {
    const s = await setup();
    // Stock exists without a purchase behind it (an opening count), so there is
    // no cost to attribute. Null says "not known"; 0 would say "cost nothing".
    await prisma.stockLevel.create({
      data: { productId: s.productId, warehouseId: s.warehouseId, quantity: dec(20) },
    });

    await sellAndDeliver(s, 5, 150);

    const [movement] = await saleMovements(s.productId);
    expect(movement.unitCost).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The same cost, frozen a second time onto the DELIVERY LINE.
//
// Deliberately a duplicate of the movement's `unitCost`, and the duplicate is
// the point. The movement ledger is the INVENTORY record, keyed by
// (sourceType, sourceId, productId, warehouseId) — reconstructing a line-level
// cost from it means every margin query joins back through a polymorphic
// source, which makes the most-read number in reporting the most fragile query
// in reporting. One nullable Decimal here turns sales margin into a two-table
// join: InvoiceLine → DeliveryLine.
//
// Frozen at write time and never recomputed, so it obeys architecture §20's
// rule rather than bending it. Null still means UNKNOWN, never free.
// ---------------------------------------------------------------------------

const deliveryLines = (productId: string) =>
  prisma.deliveryLine.findMany({
    where: { productId },
    orderBy: { delivery: { deliveredAt: "asc" } },
  });

describe("cost of goods sold is frozen onto the delivery line", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("records the product's base cost on the delivery line", async () => {
    const s = await setup();
    await buyAndReceive(s, { currency: "LYD", unitPrice: "100", quantity: "50" });

    await sellAndDeliver(s, 10, 150);

    const [line] = await deliveryLines(s.productId);
    expect(line.quantity.equals(dec(10))).toBe(true);
    expect(line.unitCostBase).not.toBeNull();
    expect(line.unitCostBase!.equals(dec(100))).toBe(true);
  });

  it("leaves the cost null for a product that has never been purchased", async () => {
    const s = await setup();
    // Stock without a purchase behind it (an opening count) has no cost to
    // attribute. A margin report must show a blank, never a 100% margin.
    await prisma.stockLevel.create({
      data: { productId: s.productId, warehouseId: s.warehouseId, quantity: dec(20) },
    });

    await sellAndDeliver(s, 5, 150);

    const [line] = await deliveryLines(s.productId);
    expect(line.unitCostBase).toBeNull();
  });

  it("a later receipt does not restate the cost of an earlier delivery", async () => {
    const s = await setup();
    await buyAndReceive(s, { currency: "LYD", unitPrice: "100", quantity: "100" });
    await sellAndDeliver(s, 10, 150);

    // A dearer container re-averages the product to 115.79.
    await buyAndReceive(s, { currency: "LYD", unitPrice: "130", quantity: "100" });
    await sellAndDeliver(s, 10, 200);

    const lines = await deliveryLines(s.productId);
    expect(lines).toHaveLength(2);
    expect(lines[0].unitCostBase!.equals(dec(100))).toBe(true);
    expect(lines[1].unitCostBase!.equals(dec("115.79"))).toBe(true);
  });

  it("ties the delivery line back to the invoice line it fulfils", async () => {
    // The join every margin query depends on: without invoiceLineId the cost
    // cannot be matched to the revenue it belongs to.
    const s = await setup();
    await buyAndReceive(s, { currency: "LYD", unitPrice: "100", quantity: "50" });
    const invoice = await sellAndDeliver(s, 10, 150);

    const [line] = await deliveryLines(s.productId);
    expect(line.invoiceLineId).not.toBeNull();
    const invoiceLine = await prisma.invoiceLine.findUniqueOrThrow({
      where: { id: line.invoiceLineId! },
    });
    expect(invoiceLine.invoiceId).toBe(invoice.id);
  });
});
