import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeProduct, makeWarehouse } from "../helpers/fixtures";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { deliverInvoice, sellAtCounter } from "@/modules/invoices/service";
import { applyMovement, receiveStock } from "@/modules/warehouses/service";

// The sale side freezes the product's USD cost beside the LYD one, at
// validation (expected) and at delivery (actual). Manual stock-in measures a
// typed cost at the cash rate and never moves the product's USD average.

async function stockUp(productId: string, warehouseId: string, quantity: number) {
  await applyMovement(prisma, {
    productId,
    warehouseId,
    type: "ADJUSTMENT",
    qtyDelta: dec(quantity),
    unitCost: dec(100),
    sourceType: "ADJUSTMENT",
    sourceId: null,
    userId: null,
  });
}

async function costedSale() {
  const setup = await setupSale();
  await prisma.product.update({
    where: { id: setup.productId },
    data: { costPriceBase: dec(108), costPriceMain: dec(12) },
  });
  await stockUp(setup.productId, setup.warehouseId, 10);
  return setup;
}

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await prisma.exchangeRate.create({
    data: { currency: "USD", effectiveFrom: new Date("2020-01-01T00:00:00.000Z"), rateToBase: dec("9") },
  });
});

describe("the sale side freezes the USD cost", () => {
  it("validation freezes the USD cost of each sale line", async () => {
    const setup = await costedSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 2, unitPrice: 200 }]);

    const line = await prisma.invoiceLine.findFirstOrThrow({ where: { invoiceId: invoice.id } });
    expect(line.expectedUnitCostMain!.equals(dec(12))).toBe(true);
  });

  it("delivery freezes the USD cost on the line and the movement", async () => {
    const setup = await costedSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 2, unitPrice: 200 }]);
    const invLine = await prisma.invoiceLine.findFirstOrThrow({ where: { invoiceId: invoice.id } });

    const delivery = await deliverInvoice({
      invoiceId: invoice.id,
      lines: [
        { productId: setup.productId, warehouseId: setup.warehouseId, invoiceLineId: invLine.id, quantity: "2" },
      ],
    });

    const dl = await prisma.deliveryLine.findFirstOrThrow({ where: { deliveryId: delivery.id } });
    expect(dl.unitCostMain!.equals(dec(12))).toBe(true);
    const move = await prisma.stockMovement.findFirstOrThrow({ where: { type: "SALE_OUT", sourceId: delivery.id } });
    expect(move.unitCostMain!.equals(dec(12))).toBe(true);
  });

  it("a counter sale freezes both in one go", async () => {
    const setup = await costedSale();
    const invoice = await sellAtCounter({
      warehouseId: setup.warehouseId,
      accountId: setup.accountId,
      rate: "1",
      discountPct: "0",
      lines: [
        { productId: setup.productId, description: "Part", quantity: "2", unitPrice: "200", discountPct: "0", taxRate: "0" },
      ],
    });

    const line = await prisma.invoiceLine.findFirstOrThrow({ where: { invoiceId: invoice.id } });
    expect(line.expectedUnitCostMain!.equals(dec(12))).toBe(true);
    const dl = await prisma.deliveryLine.findFirstOrThrow({ where: { delivery: { invoiceId: invoice.id } } });
    expect(dl.unitCostMain!.equals(dec(12))).toBe(true);
    const move = await prisma.stockMovement.findFirstOrThrow({
      where: { type: "SALE_OUT", sourceType: "DELIVERY", sourceId: dl.deliveryId },
    });
    expect(move.unitCostMain!.equals(dec(12))).toBe(true);
  });

  it("an uncosted product freezes null, not zero", async () => {
    const setup = await setupSale();
    await stockUp(setup.productId, setup.warehouseId, 5);
    await prisma.product.update({ where: { id: setup.productId }, data: { costPriceBase: null, costPriceMain: null } });
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 100 }]);
    const line = await prisma.invoiceLine.findFirstOrThrow({ where: { invoiceId: invoice.id } });
    expect(line.expectedUnitCostMain).toBeNull();
  });
});

describe("manual stock-in", () => {
  it("keeps a typed cost, takes its dinars at the cash rate, and leaves the product average alone", async () => {
    const [product, warehouse] = await Promise.all([
      makeProduct({ costPriceMain: dec(5) }),
      makeWarehouse(),
    ]);
    await prisma.exchangeRate.deleteMany();
    await prisma.exchangeRate.create({
      data: { currency: "USD", type: "CASH", effectiveFrom: new Date("2020-01-01T00:00:00.000Z"), rateToBase: dec("7") },
    });
    await prisma.exchangeRate.create({
      data: { currency: "USD", type: "BANK", effectiveFrom: new Date("2021-01-01T00:00:00.000Z"), rateToBase: dec("7.5") },
    });

    await receiveStock({ productId: product.id, warehouseId: warehouse.id, quantity: "4", initial: false, unitCost: "10" });

    const move = await prisma.stockMovement.findFirstOrThrow({ where: { productId: product.id, sourceType: "MANUAL" } });
    expect(move.unitCostMain!.equals(dec(10))).toBe(true);
    expect(move.unitCost!.equals(dec(70))).toBe(true);
    const after = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(after.costPriceMain!.equals(dec(5))).toBe(true);
  });

  it("no typed cost stays null, and a typed one survives a missing rate", async () => {
    const [product, warehouse] = await Promise.all([makeProduct(), makeWarehouse()]);
    await receiveStock({ productId: product.id, warehouseId: warehouse.id, quantity: "1", initial: false });
    await prisma.exchangeRate.deleteMany();
    await receiveStock({ productId: product.id, warehouseId: warehouse.id, quantity: "1", initial: false, unitCost: "10" });
    const moves = await prisma.stockMovement.findMany({ where: { productId: product.id } });
    expect(moves).toHaveLength(2);
    expect(moves.map((m) => m.unitCostMain?.toString() ?? null).sort()).toEqual(["10", null]);
    expect(moves.every((m) => m.unitCost === null)).toBe(true);
  });
});
