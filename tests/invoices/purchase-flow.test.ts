import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { createAccount } from "@/modules/banking/service";
import {
  confirmOrder,
  createInvoiceFromPO,
  createPurchaseOrder,
  getOrderReceivables,
  payVendor,
  receivePurchaseOrder,
  validateVendorInvoice,
} from "@/modules/invoices/service";

// ---------------------------------------------------------------------------
// The purchase pipeline's ORDERING freedoms. Receiving hangs off the PO and the
// invoice hangs off the PO, deliberately independently: a vendor's goods and a
// vendor's paperwork arrive in whatever order they arrive in. So every
// interleaving has to end with a payable invoice.
//
// Written because "receive the goods, then you can't pay the invoice any more"
// was reported: whatever else is true, taking a receipt must not consume the
// invoice's payability, and must not consume the PO's ability to raise one.
// ---------------------------------------------------------------------------

async function setupPurchase() {
  const [vendor, product, warehouse] = await Promise.all([
    makeThirdParty(),
    makeProduct(),
    makeWarehouse(),
  ]);
  const account = await createAccount({
    name: "الصندوق",
    type: "CASH",
    currency: "LYD",
    isDefault: false,
    openingBalance: "10000",
  });
  return {
    vendorId: vendor.id,
    productId: product.id,
    warehouseId: warehouse.id,
    accountId: account.id,
  };
}

type Setup = Awaited<ReturnType<typeof setupPurchase>>;

/** A CONFIRMED purchase order for 10 units at 50 (=500, no tax). */
async function confirmedPO(setup: Setup, discountPct = "0") {
  const order = await createPurchaseOrder({
    customerId: setup.vendorId,
    currency: "LYD",
    discountPct,
    lines: [
      {
        productId: setup.productId,
        description: "Part",
        quantity: "10",
        unitPrice: "50",
        discountPct: "0",
        taxRate: "0",
      },
    ],
  });
  await confirmOrder(order.id);
  return order;
}

/** Receive everything still outstanding on a PO, into one warehouse. */
async function receiveAll(orderId: string, setup: Setup) {
  const outstanding = (await getOrderReceivables(orderId)).filter(
    (row) => Number(row.remaining) > 0,
  );
  return receivePurchaseOrder({
    orderId,
    lines: outstanding.map((row) => ({
      productId: row.productId,
      warehouseId: setup.warehouseId,
      quantity: row.remaining,
    })),
  });
}

/** What the detail page calls `payable` — status plus something still owed. */
async function payableState(invoiceId: string) {
  const invoice = await prisma.invoice.findUniqueOrThrow({
    where: { id: invoiceId },
    select: { status: true, total: true, paidAmount: true },
  });
  return {
    status: invoice.status,
    remaining: invoice.total.minus(invoice.paidAmount),
  };
}

describe("purchase pipeline ordering", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("a receipt taken AFTER the invoice is validated leaves it payable", async () => {
    const setup = await setupPurchase();
    const order = await confirmedPO(setup);
    const invoice = await createInvoiceFromPO(order.id);
    await validateVendorInvoice(invoice.id, "V-1");

    const before = await payableState(invoice.id);
    expect(before.status).toBe("VALIDATED");
    expect(before.remaining.equals(dec(500))).toBe(true);

    await receiveAll(order.id, setup);

    // The receipt touches stock and product cost, never the invoice.
    const after = await payableState(invoice.id);
    expect(after.status).toBe("VALIDATED");
    expect(after.remaining.equals(dec(500))).toBe(true);

    await payVendor({
      customerId: setup.vendorId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "500" }],
    });
    expect((await payableState(invoice.id)).status).toBe("PAID");
  });

  // Receiving requires a validated vendor invoice. This used to be allowed, and
  // it was the hole that made landed costs unenterable: they can only be raised
  // against a validated purchase invoice, and only until the first receipt, so
  // receiving first closed that window before it ever opened.
  it("refuses to receive against a PO with no invoice", async () => {
    const setup = await setupPurchase();
    const order = await confirmedPO(setup);

    await expect(receiveAll(order.id, setup)).rejects.toMatchObject({
      code: "RECEIPT_NEEDS_INVOICE",
    });
  });

  it("refuses to receive while the vendor invoice is still a draft", async () => {
    const setup = await setupPurchase();
    const order = await confirmedPO(setup);
    await createInvoiceFromPO(order.id); // DRAFT

    await expect(receiveAll(order.id, setup)).rejects.toMatchObject({
      code: "RECEIPT_NEEDS_INVOICE",
    });
  });

  it("receives once the vendor invoice is validated, and the invoice stays payable", async () => {
    const setup = await setupPurchase();
    const order = await confirmedPO(setup);
    const invoice = await createInvoiceFromPO(order.id);
    await validateVendorInvoice(invoice.id, "V-2");

    await receiveAll(order.id, setup);

    // The PO stays CONFIRMED after a full receipt — completion is derived from
    // the receipts, not stamped on the order.
    const afterReceipt = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      select: { status: true },
    });
    expect(afterReceipt.status).toBe("CONFIRMED");

    await payVendor({
      customerId: setup.vendorId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "500" }],
    });
    expect((await payableState(invoice.id)).status).toBe("PAID");
  });

  it("a partial receipt leaves both the rest of the goods and the whole invoice open", async () => {
    const setup = await setupPurchase();
    const order = await confirmedPO(setup);
    const invoice = await createInvoiceFromPO(order.id);
    await validateVendorInvoice(invoice.id, "V-3");

    await receivePurchaseOrder({
      orderId: order.id,
      lines: [{ productId: setup.productId, warehouseId: setup.warehouseId, quantity: "4" }],
    });

    const outstanding = await getOrderReceivables(order.id);
    expect(outstanding.map((r) => r.remaining)).toEqual(["6"]);

    const state = await payableState(invoice.id);
    expect(state.status).toBe("VALIDATED");
    expect(state.remaining.equals(dec(500))).toBe(true);
  });

  it("the receipt reports the invoice it belongs to, so the UI can return to it", async () => {
    const setup = await setupPurchase();
    const order = await confirmedPO(setup);
    const invoice = await createInvoiceFromPO(order.id);
    await validateVendorInvoice(invoice.id, "V-4");

    const receipt = await receiveAll(order.id, setup);
    expect(receipt.invoiceId).toBe(invoice.id);
  });
});
