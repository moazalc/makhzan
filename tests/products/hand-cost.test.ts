import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { createProduct, updateProduct } from "@/modules/products/service";
import { productInputSchema } from "@/modules/products/schema";
import { planImport } from "@/lib/import/plan";
import { commitImport } from "@/lib/import/commit";
import { productImportResource } from "@/modules/products/import";
import { receiveStock } from "@/modules/warehouses/service";
import {
  confirmOrder,
  createInvoiceFromPO,
  createPurchaseOrder,
  getOrderReceivables,
  receivePurchaseOrder,
  validateVendorInvoice,
} from "@/modules/invoices/service";

// A cost typed by hand (product form, product edit, import) is recorded in
// ProductCostChange in the main currency, with its dinar twin at the CASH rate.

function input(over: Record<string, unknown> = {}) {
  return productInputSchema.parse({
    label: "فلتر",
    forSale: true,
    forPurchase: true,
    currency: "LYD",
    priceLocked: false,
    unit: "PIECE",
    sellPrice: "",
    retailPrice: "",
    costPriceMain: "",
    bulkMarginPct: "",
    retailMarginPct: "",
    taxRate: "",
    minStock: "",
    maxStock: "",
    size: "",
    volume: "",
    weight: "",
    area: "",
    ...over,
  });
}

const changes = (productId: string) =>
  prisma.productCostChange.findMany({ where: { productId }, orderBy: { createdAt: "asc" } });

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await prisma.exchangeRate.create({
    data: { currency: "USD", effectiveFrom: new Date("2020-01-01T00:00:00.000Z"), rateToBase: dec(7) },
  });
});

describe("hand-typed costs", () => {
  it("creating a product with a cost records it in USD", async () => {
    const p = await createProduct(input({ costPriceMain: "10" }));
    const rows = await changes(p.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe("FORM");
    expect(rows[0].costMain!.equals(dec(10))).toBe(true);
    expect(rows[0].usdRate!.equals(dec(7))).toBe(true);
    expect(rows[0].costBase!.equals(dec(70))).toBe(true);
    expect(rows[0].userId).not.toBeNull();
    const stored = await prisma.product.findUniqueOrThrow({ where: { id: p.id } });
    expect(stored.costPriceMain!.equals(dec(10))).toBe(true);
  });

  it("creating without a cost records nothing", async () => {
    const p = await createProduct(input());
    expect(await changes(p.id)).toHaveLength(0);
  });

  it("editing without changing the cost records nothing", async () => {
    const p = await createProduct(input({ costPriceMain: "10" }));
    await updateProduct(p.id, input({ costPriceMain: "10.00", label: "فلتر زيت" }));
    expect(await changes(p.id)).toHaveLength(1);
  });

  it("editing to a new cost records a change", async () => {
    const p = await createProduct(input({ costPriceMain: "10" }));
    await updateProduct(p.id, input({ costPriceMain: "20" }));
    const rows = await changes(p.id);
    expect(rows).toHaveLength(2);
    expect(rows[1].costMain!.equals(dec(20))).toBe(true);
    const stored = await prisma.product.findUniqueOrThrow({ where: { id: p.id } });
    expect(stored.costPriceMain!.equals(dec(20))).toBe(true);
  });

  it("clearing the cost clears the USD cost", async () => {
    const p = await createProduct(input({ costPriceMain: "10" }));
    await updateProduct(p.id, input());
    const rows = await changes(p.id);
    expect(rows).toHaveLength(2);
    expect(rows[1].costBase).toBeNull();
    expect(rows[1].costMain).toBeNull();
    expect(rows[1].usdRate).toBeNull();
    const stored = await prisma.product.findUniqueOrThrow({ where: { id: p.id } });
    expect(stored.costPriceMain).toBeNull();
  });

  it("an import that sets a cost records an IMPORT row", async () => {
    const headers = ["label", "costPriceMain"];
    const rows = [
      ["فلتر زيت", "10"],
      ["مكبح", ""],
    ];
    const plan = await planImport({
      resource: productImportResource,
      headers,
      rows,
      mapping: headers,
    });
    await commitImport({ resource: productImportResource, plan, fileName: "t.xlsx" });
    const costed = await prisma.product.findFirstOrThrow({ where: { label: "فلتر زيت" } });
    const bare = await prisma.product.findFirstOrThrow({ where: { label: "مكبح" } });
    const recorded = await changes(costed.id);
    expect(recorded).toHaveLength(1);
    expect(recorded[0].source).toBe("IMPORT");
    expect(recorded[0].costMain!.equals(dec(10))).toBe(true);
    expect(costed.costPriceMain!.equals(dec(10))).toBe(true);
    expect(await changes(bare.id)).toHaveLength(0);
  });

  it("the dinar twin uses the cash rate, not a bank rate", async () => {
    await prisma.exchangeRate.create({
      data: { currency: "USD", type: "BANK", effectiveFrom: new Date("2021-01-01T00:00:00.000Z"), rateToBase: dec(5) },
    });
    const p = await createProduct(input({ costPriceMain: "10" }));
    const [row] = await changes(p.id);
    expect(row.usdRate!.equals(dec(7))).toBe(true);
    expect(row.costBase!.equals(dec(70))).toBe(true);
  });

  it("with no cash rate on file the typed cost still stands", async () => {
    await prisma.exchangeRate.deleteMany();
    const p = await createProduct(input({ costPriceMain: "10" }));
    const [row] = await changes(p.id);
    expect(row.costMain!.equals(dec(10))).toBe(true);
    expect(row.costBase).toBeNull();
    expect(row.usdRate).toBeNull();
  });

  it("a hand-typed cost seeds the average the next receipt blends with", async () => {
    const p = await createProduct(input({ costPriceMain: "10" }));
    const warehouse = await makeWarehouse();
    const vendor = await makeThirdParty();
    await receiveStock({ productId: p.id, warehouseId: warehouse.id, quantity: "10", initial: false });

    const order = await createPurchaseOrder({
      customerId: vendor.id,
      currency: "USD",
      discountPct: "0",
      lines: [
        { productId: p.id, description: "Filter", quantity: "10", unitPrice: "14", discountPct: "0", taxRate: "0" },
      ],
    });
    await confirmOrder(order.id);
    const invoice = await createInvoiceFromPO(order.id);
    await validateVendorInvoice(invoice.id, `V-${order.ref}`);
    const outstanding = (await getOrderReceivables(order.id)).filter((r) => Number(r.remaining) > 0);
    await receivePurchaseOrder({
      orderId: order.id,
      lines: outstanding.map((r) => ({ productId: r.productId, warehouseId: warehouse.id, quantity: r.remaining })),
    });

    const stored = await prisma.product.findUniqueOrThrow({ where: { id: p.id } });
    expect(stored.costPriceMain!.equals(dec(12))).toBe(true);
  });
});
