import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { createAccount } from "@/modules/banking/service";
import {
  confirmOrder,
  createCreditNote,
  createInvoiceFromOrder,
  createInvoiceFromPO,
  createOrder,
  createPurchaseOrder,
  docDiscountAmountOf,
  grossBeforeDocDiscount,
  receivePurchaseOrder,
  updateInvoice,
  validateInvoice,
  validateVendorInvoice,
} from "@/modules/invoices/service";

// ---------------------------------------------------------------------------
// The whole-document discount (Order/Invoice `discountPct`).
//
// The design claim under test is that it is FOLDED INTO THE LINE NETS, not
// subtracted at the end. That is what makes it reach the three things that only
// ever read line nets: the purchase cost basis that feeds Product.costPriceBase,
// the totals frozen at validation, and per-line crediting. Each of those gets a
// test here, because a footer-style implementation would pass a naive
// "does the total go down" check and silently break all three.
// ---------------------------------------------------------------------------

const n = (d: unknown) => Number(String(d));

async function setupSale() {
  const [customer, product] = await Promise.all([makeThirdParty(), makeProduct()]);
  return { customerId: customer.id, productId: product.id };
}

async function setupPurchase() {
  const [vendor, product, warehouse] = await Promise.all([
    makeThirdParty(),
    makeProduct(),
    makeWarehouse(),
  ]);
  await createAccount({
    name: "الصندوق",
    type: "CASH",
    currency: "LYD",
    isDefault: false,
    openingBalance: "10000",
  });
  return { vendorId: vendor.id, productId: product.id, warehouseId: warehouse.id };
}

/** One line: `qty` × `price`, no line discount, no tax. */
const oneLine = (productId: string, quantity: string, unitPrice: string) => [
  { productId, description: "Part", quantity, unitPrice, discountPct: "0", taxRate: "0" },
];

describe("whole-document discount", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("discounts the invoice total and every line net it is built from", async () => {
    const setup = await setupSale();
    const order = await createOrder({
      customerId: setup.customerId,
      currency: "LYD",
      discountPct: "10",
      lines: oneLine(setup.productId, "2", "100"), // 200 gross → 180 net
    });
    await confirmOrder(order.id);
    const invoice = await createInvoiceFromOrder(order.id);

    expect(n(invoice.subtotal)).toBe(180);
    expect(n(invoice.total)).toBe(180);
    // The frozen LINE carries the discount too — this is the whole point.
    expect(n(invoice.lines[0].lineSubtotal)).toBe(180);
    expect(n(invoice.discountPct)).toBe(10);
  });

  it("stacks on top of a line's own discount, and taxes only what's left", async () => {
    const setup = await setupSale();
    // 100 gross, less 10% on the line = 90, less 10% on the document = 81,
    // then 5% tax on 81 = 4.05. Tax must NOT be charged on the pre-discount 90.
    const order = await createOrder({
      customerId: setup.customerId,
      currency: "LYD",
      discountPct: "10",
      lines: [
        {
          productId: setup.productId,
          description: "Part",
          quantity: "1",
          unitPrice: "100",
          discountPct: "10",
          taxRate: "5",
        },
      ],
    });
    await confirmOrder(order.id);
    const invoice = await createInvoiceFromOrder(order.id);

    expect(n(invoice.subtotal)).toBe(81);
    expect(n(invoice.taxTotal)).toBe(4.05);
    expect(n(invoice.total)).toBe(85.05);
  });

  it("survives validation, which recomputes totals from the frozen lines", async () => {
    const setup = await setupSale();
    const order = await createOrder({
      customerId: setup.customerId,
      currency: "LYD",
      discountPct: "25",
      lines: oneLine(setup.productId, "1", "400"), // → 300
    });
    await confirmOrder(order.id);
    const draft = await createInvoiceFromOrder(order.id);
    const validated = await validateInvoice(draft.id);

    expect(n(validated.total)).toBe(300);
  });

  it("is editable on a DRAFT invoice, and re-prices the lines when changed", async () => {
    const setup = await setupSale();
    const order = await createOrder({
      customerId: setup.customerId,
      currency: "LYD",
      discountPct: "0",
      lines: oneLine(setup.productId, "1", "100"),
    });
    await confirmOrder(order.id);
    const draft = await createInvoiceFromOrder(order.id);
    expect(n(draft.total)).toBe(100);

    const edited = await updateInvoice(draft.id, {
      customerId: setup.customerId,
      currency: "LYD",
      discountPct: "20",
      lines: oneLine(setup.productId, "1", "100"),
    });

    expect(n(edited.discountPct)).toBe(20);
    expect(n(edited.total)).toBe(80);
    expect(n(edited.lines[0].lineSubtotal)).toBe(80);
  });

  // -- the purchase cost basis -------------------------------------------------

  it("lowers the cost the goods are received at", async () => {
    // Receipts hang off the ORDER, and the cost basis is read from the ORDER's
    // lines (receivableOf takes order.discountPct) — not from the invoice. An
    // invoice-only discount would cost these parts at 50 forever.
    const setup = await setupPurchase();
    const order = await createPurchaseOrder({
      customerId: setup.vendorId,
      currency: "LYD",
      discountPct: "20",
      lines: oneLine(setup.productId, "10", "50"), // 500 gross → 400 net → 40/unit
    });
    await confirmOrder(order.id);
    // Receiving requires a validated vendor invoice; it inherits the PO's
    // document discount, so the 40/unit basis is unchanged by its presence.
    const invoice = await createInvoiceFromPO(order.id);
    await validateVendorInvoice(invoice.id, "V-RECV");

    await receivePurchaseOrder({
      orderId: order.id,
      lines: [{ productId: setup.productId, warehouseId: setup.warehouseId, quantity: "10" }],
    });

    const product = await prisma.product.findUniqueOrThrow({ where: { id: setup.productId } });
    expect(n(product.costPriceMain!)).toBe(8);

    const movement = await prisma.stockMovement.findFirstOrThrow({
      where: { productId: setup.productId, type: "PURCHASE_IN" },
    });
    expect(n(movement.unitCostMain!)).toBe(8);
  });

  it("carries onto the vendor invoice raised from the PO", async () => {
    const setup = await setupPurchase();
    const order = await createPurchaseOrder({
      customerId: setup.vendorId,
      currency: "LYD",
      discountPct: "20",
      lines: oneLine(setup.productId, "10", "50"),
    });
    await confirmOrder(order.id);
    const invoice = await createInvoiceFromPO(order.id);

    expect(n(invoice.discountPct)).toBe(20);
    expect(n(invoice.total)).toBe(400);

    // And the payable posted at validation is the discounted figure.
    const validated = await validateVendorInvoice(invoice.id, "V-1");
    expect(n(validated.total)).toBe(400);
  });

  // -- crediting ---------------------------------------------------------------

  it("credits at the discounted rate, not the list price", async () => {
    // Crediting 1 of 4 units on a 25%-discounted invoice must hand back 75, not
    // the undiscounted 100 — otherwise a discounted invoice can be credited for
    // more than it ever charged.
    const setup = await setupSale();
    const order = await createOrder({
      customerId: setup.customerId,
      currency: "LYD",
      discountPct: "25",
      lines: oneLine(setup.productId, "4", "100"), // 400 → 300
    });
    await confirmOrder(order.id);
    const draft = await createInvoiceFromOrder(order.id);
    const invoice = await validateInvoice(draft.id);
    expect(n(invoice.total)).toBe(300);

    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: draft.lines[0].id, quantity: "1" }],
    });

    expect(n(note.total)).toBe(75);
    expect(n(note.discountPct)).toBe(25);
  });

  // -- the derived display figure ---------------------------------------------

  it("derives the discount amount from the lines, so it can't contradict the subtotal", async () => {
    const setup = await setupSale();
    const order = await createOrder({
      customerId: setup.customerId,
      currency: "LYD",
      discountPct: "15",
      lines: oneLine(setup.productId, "3", "33.33"), // 99.99 gross → 84.99
    });
    await confirmOrder(order.id);
    const invoice = await createInvoiceFromOrder(order.id);

    const gross = grossBeforeDocDiscount(invoice.lines);
    expect(n(gross)).toBe(99.99);
    // gross − subtotal, to the cent, whatever the rounding did.
    expect(n(docDiscountAmountOf(invoice))).toBe(n(gross) - n(invoice.subtotal));
  });

  // The form lets the discount be typed as an AMOUNT and stores the percentage
  // it works out to, which is only honest if the column keeps enough decimals.
  // At the old Decimal(5,2) this exact case stored 8.10% and gave back 999.60 —
  // 40 piastres short of the figure the user actually typed.
  it("honours an amount-derived percentage to the cent", async () => {
    const setup = await setupSale();
    const gross = 12345.67;
    const wanted = 1000; // "take 1,000 off"
    const pct = String(Math.round((wanted / gross) * 100 * 1e6) / 1e6); // what the field submits

    const order = await createOrder({
      customerId: setup.customerId,
      currency: "LYD",
      discountPct: pct,
      lines: oneLine(setup.productId, "1", String(gross)),
    });
    await confirmOrder(order.id);
    const invoice = await createInvoiceFromOrder(order.id);

    expect(n(grossBeforeDocDiscount(invoice.lines))).toBe(gross);
    expect(n(docDiscountAmountOf(invoice))).toBe(wanted);
    expect(n(invoice.subtotal)).toBe(gross - wanted);
  });

  it("reports no discount amount when there is no document discount", async () => {
    const setup = await setupSale();
    const order = await createOrder({
      customerId: setup.customerId,
      currency: "LYD",
      discountPct: "0",
      lines: oneLine(setup.productId, "1", "100"),
    });
    await confirmOrder(order.id);
    const invoice = await createInvoiceFromOrder(order.id);

    expect(n(docDiscountAmountOf(invoice))).toBe(0);
  });

  it("rejects a discount outside 0–100 at the schema boundary", async () => {
    const { orderInputSchema } = await import("@/modules/invoices/schema");
    const bad = orderInputSchema.safeParse({
      customerId: "x",
      currency: "LYD",
      discountPct: "150",
      lines: [
        { description: "a", quantity: "1", unitPrice: "1", discountPct: "0", taxRate: "0" },
      ],
    });
    expect(bad.success).toBe(false);

    // And it defaults to zero when the field is simply absent.
    const absent = orderInputSchema.safeParse({
      customerId: "x",
      currency: "LYD",
      lines: [
        { description: "a", quantity: "1", unitPrice: "1", discountPct: "0", taxRate: "0" },
      ],
    });
    expect(absent.success).toBe(true);
    if (absent.success) expect(absent.data.discountPct).toBe("0");
  });
});
