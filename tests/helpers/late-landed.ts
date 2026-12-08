import { prisma } from "./db";
import { dec, makeProduct, makeThirdParty, makeWarehouse } from "./fixtures";
import {
  confirmOrder,
  createInvoiceFromPO,
  createLandedCost,
  createPurchaseOrder,
  receivePurchaseOrder,
  validateVendorInvoice,
} from "@/modules/invoices/service";

/** A USD order for 10 units at $10 (subtotal $100), received in full, then a $100 freight bill entered late. Needs a USD rate of 10. */
export async function lateLandedCost() {
  const [vendor, product, warehouse, category] = await Promise.all([
    makeThirdParty(),
    makeProduct(),
    makeWarehouse(),
    prisma.expenseCategory.create({ data: { name: "شحن" } }),
  ]);
  const order = await createPurchaseOrder({
    customerId: vendor.id,
    currency: "USD",
    discountPct: "0",
    lines: [{ productId: product.id, description: "Filter", quantity: "10", unitPrice: "10", discountPct: "0", taxRate: "0" }],
  });
  await confirmOrder(order.id);
  const invoice = await createInvoiceFromPO(order.id);
  await validateVendorInvoice(invoice.id, "V-1");
  await receivePurchaseOrder({ orderId: order.id, lines: [{ productId: product.id, warehouseId: warehouse.id, quantity: "10" }] });
  const landed = await createLandedCost({
    invoiceId: invoice.id,
    date: new Date().toISOString(),
    lines: [{ label: "Freight", categoryId: category.id, amount: "100", currency: "USD", exchangeRate: "10" }],
  });
  return { invoiceId: invoice.id, productId: product.id, landedCostId: landed.id };
}

export const rate10 = () =>
  prisma.exchangeRate.create({ data: { currency: "USD", effectiveFrom: new Date(Date.now() - 3_600_000), rateToBase: dec("10") } });
