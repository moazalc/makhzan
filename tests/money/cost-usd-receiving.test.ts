import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import {
  confirmOrder,
  createInvoiceFromPO,
  createLandedCost,
  createPurchaseOrder,
  getOrderReceivables,
  receivePurchaseOrder,
  validateVendorInvoice,
} from "@/modules/invoices/service";

// Receiving freezes the USD unit cost beside the LYD one and moves the USD
// moving average (lib/cost-usd.ts). Nothing visible changes: these are new
// columns only.

async function setup() {
  const [vendor, product, warehouse, category] = await Promise.all([
    makeThirdParty(),
    makeProduct(),
    makeWarehouse(),
    prisma.expenseCategory.create({ data: { name: "شحن" } }),
  ]);
  return { vendorId: vendor.id, productId: product.id, warehouseId: warehouse.id, categoryId: category.id };
}
type Setup = Awaited<ReturnType<typeof setup>>;

async function purchase(
  s: Setup,
  { currency, unitPrice, quantity }: { currency: "LYD" | "USD"; unitPrice: string; quantity: string },
) {
  const order = await createPurchaseOrder({
    customerId: s.vendorId,
    currency,
    discountPct: "0",
    lines: [{ productId: s.productId, description: "Filter", quantity, unitPrice, discountPct: "0", taxRate: "0" }],
  });
  await confirmOrder(order.id);
  const invoice = await createInvoiceFromPO(order.id);
  await validateVendorInvoice(invoice.id, `V-${order.ref}`);
  return { order, invoice };
}

async function receiveAll(orderId: string, s: Setup) {
  const outstanding = (await getOrderReceivables(orderId)).filter((r) => Number(r.remaining) > 0);
  return receivePurchaseOrder({
    orderId,
    lines: outstanding.map((r) => ({ productId: r.productId, warehouseId: s.warehouseId, quantity: r.remaining })),
  });
}

const product = (id: string) => prisma.product.findUniqueOrThrow({ where: { id } });

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await prisma.exchangeRate.create({
    data: { currency: "USD", effectiveFrom: new Date("2020-01-01T00:00:00.000Z"), rateToBase: dec("9") },
  });
});

describe("receiving writes the USD cost", () => {
  it("a USD receipt freezes its USD unit cost and average", async () => {
    const s = await setup();
    const { order, invoice } = await purchase(s, { currency: "USD", unitPrice: "10", quantity: "100" });
    await createLandedCost({
      invoiceId: invoice.id,
      lines: [{ label: "Freight", categoryId: s.categoryId, amount: "200", currency: "USD", exchangeRate: "9" }],
    });
    const inv = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });

    const receipt = await receiveAll(order.id, s);

    const stored = await prisma.receipt.findUniqueOrThrow({ where: { id: receipt.id }, include: { lines: true } });
    expect(stored.landedRateUsd!.equals(dec("1.2"))).toBe(true);
    expect(stored.usdRate!.equals(inv.usdRate!)).toBe(true);
    expect(stored.lines[0].unitCostUsd!.equals(dec(12))).toBe(true);
    const move = await prisma.stockMovement.findFirstOrThrow({ where: { type: "PURCHASE_IN", sourceId: receipt.id } });
    expect(move.unitCostUsd!.equals(dec(12))).toBe(true);
    expect((await product(s.productId)).costPriceUsd!.equals(dec(12))).toBe(true);
  });

  it("a second receipt blends the USD average", async () => {
    const s = await setup();
    const first = await purchase(s, { currency: "USD", unitPrice: "12", quantity: "10" });
    await receiveAll(first.order.id, s);
    expect((await product(s.productId)).costPriceUsd!.equals(dec(12))).toBe(true);

    const second = await purchase(s, { currency: "USD", unitPrice: "8", quantity: "10" });
    await receiveAll(second.order.id, s);

    expect((await product(s.productId)).costPriceUsd!.equals(dec(10))).toBe(true);
  });

  it("an unknown unit cost leaves the average unknown and never blocks receiving", async () => {
    const s = await setup();
    await prisma.exchangeRate.deleteMany();
    const { order, invoice } = await purchase(s, { currency: "LYD", unitPrice: "95", quantity: "10" });
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).usdRate).toBeNull();

    const receipt = await receiveAll(order.id, s);

    const stored = await prisma.receipt.findUniqueOrThrow({ where: { id: receipt.id }, include: { lines: true } });
    expect(stored.usdRate).toBeNull();
    expect(stored.landedRateUsd).toBeNull();
    expect(stored.lines[0].unitCostUsd).toBeNull();
    expect(stored.lines[0].unitCost.equals(dec(95))).toBe(true);
    const move = await prisma.stockMovement.findFirstOrThrow({ where: { type: "PURCHASE_IN", sourceId: receipt.id } });
    expect(move.unitCostUsd).toBeNull();
    expect(move.unitCost!.equals(dec(95))).toBe(true);
    const p = await product(s.productId);
    expect(p.costPriceUsd).toBeNull();
    expect(p.costPriceBase!.equals(dec(95))).toBe(true);
  });
});
