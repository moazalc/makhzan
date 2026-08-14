import { beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeProduct, makeThirdParty } from "../helpers/fixtures";
import {
  confirmOrder,
  createCreditNote,
  createInvoiceFromOrder,
  createInvoiceFromPO,
  createOrder,
  createPurchaseOrder,
  getPartyPriceHistory,
  validateInvoice,
  validateVendorInvoice,
} from "@/modules/invoices/service";

// ---------------------------------------------------------------------------
// Price history — "what did I charge THIS customer for THIS part last time",
// and its mirror on the buying side.
//
// The figure under test is the EFFECTIVE unit price (lineSubtotal / quantity),
// not the typed `unitPrice`: a line sold at 100 less 10% was bought for 90, and
// quoting 100 back at the salesman answers a question nobody asked. Everything
// else here is about what must NOT appear — drafts, credit notes, other
// parties, the other direction — because each of those would read as a real
// sale at a price that never happened.
// ---------------------------------------------------------------------------

const n = (s: string) => Number(s);

/** One line: `qty` × `price`, optional line discount, no tax. */
const oneLine = (productId: string, quantity: string, unitPrice: string, discountPct = "0") => [
  { productId, description: "Part", quantity, unitPrice, discountPct, taxRate: "0" },
];

/**
 * A validated SALE invoice for `customerId` at `unitPrice`. Returns the
 * validated row alongside the draft's lines (validation returns the invoice
 * without them, and the credit-note test needs a line id).
 */
async function sell(
  customerId: string,
  productId: string,
  unitPrice: string,
  opts: {
    currency?: "LYD" | "USD" | "AED";
    quantity?: string;
    lineDiscount?: string;
    docDiscount?: string;
  } = {},
) {
  const currency = opts.currency ?? "LYD";
  const order = await createOrder({
    customerId,
    currency,
    // Non-base documents carry an explicit rate so the test never depends on a
    // rate happening to be on file for the day.
    exchangeRate: currency === "LYD" ? undefined : "5",
    discountPct: opts.docDiscount ?? "0",
    lines: oneLine(productId, opts.quantity ?? "1", unitPrice, opts.lineDiscount ?? "0"),
  });
  await confirmOrder(order.id);
  const draft = await createInvoiceFromOrder(order.id);
  const invoice = await validateInvoice(draft.id);
  return { ...invoice, lines: draft.lines };
}

/** A validated PURCHASE invoice from `vendorId` at `unitCost`. */
async function buy(vendorId: string, productId: string, unitCost: string, vendorRef: string) {
  const order = await createPurchaseOrder({
    customerId: vendorId,
    currency: "LYD",
    discountPct: "0",
    lines: oneLine(productId, "1", unitCost),
  });
  await confirmOrder(order.id);
  const draft = await createInvoiceFromPO(order.id);
  return validateVendorInvoice(draft.id, vendorRef);
}

describe("party price history", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  // -- the sales side ---------------------------------------------------------

  it("returns the last three sales of a product to a customer, newest first", async () => {
    const [customer, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    for (const price of ["100", "110", "120", "130"]) {
      await sell(customer.id, product.id, price);
    }

    const history = await getPartyPriceHistory({
      partyId: customer.id,
      productIds: [product.id],
      direction: "SALE",
    });

    const rows = history[product.id] ?? [];
    expect(rows.map((r) => n(r.unitPrice))).toEqual([130, 120, 110]);
    // The oldest sale falls off the end — three is the whole point.
    expect(rows).toHaveLength(3);
  });

  it("reports the price actually paid, not the price typed", async () => {
    const [customer, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    // 100 less 10% on the line, less another 20% on the document = 72.
    await sell(customer.id, product.id, "100", { lineDiscount: "10", docDiscount: "20" });

    const history = await getPartyPriceHistory({
      partyId: customer.id,
      productIds: [product.id],
      direction: "SALE",
    });

    const [row] = history[product.id] ?? [];
    expect(n(row.unitPrice)).toBe(72);
    // The list price rides along so the tooltip can say "72 (was 100)".
    expect(n(row.listPrice)).toBe(100);
    expect(row.discounted).toBe(true);
  });

  it("marks an undiscounted sale as such", async () => {
    const [customer, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    await sell(customer.id, product.id, "100");

    const history = await getPartyPriceHistory({
      partyId: customer.id,
      productIds: [product.id],
      direction: "SALE",
    });

    const [row] = history[product.id] ?? [];
    expect(row.discounted).toBe(false);
    expect(n(row.unitPrice)).toBe(n(row.listPrice));
  });

  it("does not call a fractional-quantity line discounted on a rounding crumb", async () => {
    // 0.333 × 100 = 33.30 after rounding, so lineSubtotal/quantity comes back as
    // 99.9099… — not 100. Deriving `discounted` by comparing those two figures
    // would flag this undiscounted line, which is why it reads the stored
    // percentages instead.
    const [customer, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    await sell(customer.id, product.id, "100", { quantity: "0.333" });

    const history = await getPartyPriceHistory({
      partyId: customer.id,
      productIds: [product.id],
      direction: "SALE",
    });

    const [row] = history[product.id] ?? [];
    expect(row.discounted).toBe(false);
    expect(n(row.listPrice)).toBe(100);
  });

  it("carries the document's own currency, never a converted figure", async () => {
    const [customer, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    await sell(customer.id, product.id, "100", { currency: "LYD" });
    await sell(customer.id, product.id, "20", { currency: "USD" });

    const history = await getPartyPriceHistory({
      partyId: customer.id,
      productIds: [product.id],
      direction: "SALE",
    });

    const rows = history[product.id] ?? [];
    expect(rows.map((r) => [r.currency, n(r.unitPrice)])).toEqual([
      ["USD", 20],
      ["LYD", 100],
    ]);
  });

  it("links each row to its invoice, by permanent number once it has one", async () => {
    const [customer, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    const invoice = await sell(customer.id, product.id, "100");

    const history = await getPartyPriceHistory({
      partyId: customer.id,
      productIds: [product.id],
      direction: "SALE",
    });

    const [row] = history[product.id] ?? [];
    expect(row.invoiceId).toBe(invoice.id);
    expect(row.label).toBe(invoice.number ?? invoice.ref);
    expect(row.date).toBe(invoice.date.toISOString());
  });

  // -- what must not show up --------------------------------------------------

  it("ignores drafts — an unvalidated price was never agreed", async () => {
    const [customer, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    const order = await createOrder({
      customerId: customer.id,
      currency: "LYD",
      discountPct: "0",
      lines: oneLine(product.id, "1", "999"),
    });
    await confirmOrder(order.id);
    await createInvoiceFromOrder(order.id); // left DRAFT

    const history = await getPartyPriceHistory({
      partyId: customer.id,
      productIds: [product.id],
      direction: "SALE",
    });

    expect(history[product.id] ?? []).toHaveLength(0);
  });

  it("ignores credit notes, which price the same line as a reversal", async () => {
    const [customer, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    const invoice = await sell(customer.id, product.id, "100", { quantity: "4" });
    await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: invoice.lines[0].id, quantity: "1" }],
    });

    const history = await getPartyPriceHistory({
      partyId: customer.id,
      productIds: [product.id],
      direction: "SALE",
    });

    // One row — the sale. Not two.
    expect(history[product.id] ?? []).toHaveLength(1);
  });

  it("never leaks another customer's price", async () => {
    const [a, b, product] = await Promise.all([makeThirdParty(), makeThirdParty(), makeProduct()]);
    await sell(a.id, product.id, "100");
    await sell(b.id, product.id, "500");

    const history = await getPartyPriceHistory({
      partyId: a.id,
      productIds: [product.id],
      direction: "SALE",
    });

    expect((history[product.id] ?? []).map((r) => n(r.unitPrice))).toEqual([100]);
  });

  it("keeps each product's history to itself", async () => {
    const [customer, one, two] = await Promise.all([
      makeThirdParty(),
      makeProduct(),
      makeProduct(),
    ]);
    await sell(customer.id, one.id, "100");
    await sell(customer.id, two.id, "200");

    const history = await getPartyPriceHistory({
      partyId: customer.id,
      productIds: [one.id, two.id],
      direction: "SALE",
    });

    expect((history[one.id] ?? []).map((r) => n(r.unitPrice))).toEqual([100]);
    expect((history[two.id] ?? []).map((r) => n(r.unitPrice))).toEqual([200]);
  });

  it("returns nothing for a party that has never traded the product", async () => {
    const [customer, product] = await Promise.all([makeThirdParty(), makeProduct()]);

    const history = await getPartyPriceHistory({
      partyId: customer.id,
      productIds: [product.id],
      direction: "SALE",
    });

    expect(history[product.id]).toBeUndefined();
  });

  it("returns nothing when asked about no products at all", async () => {
    const customer = await makeThirdParty();
    const history = await getPartyPriceHistory({
      partyId: customer.id,
      productIds: [],
      direction: "SALE",
    });
    expect(history).toEqual({});
  });

  // -- the buying side --------------------------------------------------------

  it("returns the last three costs from a vendor, newest first", async () => {
    const [vendor, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    let i = 0;
    for (const cost of ["40", "45", "50", "55"]) {
      await buy(vendor.id, product.id, cost, `V-${i++}`);
    }

    const history = await getPartyPriceHistory({
      partyId: vendor.id,
      productIds: [product.id],
      direction: "PURCHASE",
    });

    expect((history[product.id] ?? []).map((r) => n(r.unitPrice))).toEqual([55, 50, 45]);
  });

  it("keeps the two directions apart", async () => {
    // The same third party can be both a customer and a supplier. What we sold
    // them is not what they charged us.
    const [party, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    await sell(party.id, product.id, "100");
    await buy(party.id, product.id, "40", "V-1");

    const [sales, purchases] = await Promise.all([
      getPartyPriceHistory({
        partyId: party.id,
        productIds: [product.id],
        direction: "SALE",
      }),
      getPartyPriceHistory({
        partyId: party.id,
        productIds: [product.id],
        direction: "PURCHASE",
      }),
    ]);

    expect((sales[product.id] ?? []).map((r) => n(r.unitPrice))).toEqual([100]);
    expect((purchases[product.id] ?? []).map((r) => n(r.unitPrice))).toEqual([40]);
  });

  it("labels a vendor invoice by the vendor's own reference when there is one", async () => {
    const [vendor, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    await buy(vendor.id, product.id, "40", "ACME-77");

    const history = await getPartyPriceHistory({
      partyId: vendor.id,
      productIds: [product.id],
      direction: "PURCHASE",
    });

    const [row] = history[product.id] ?? [];
    expect(row.label).toBe("ACME-77");
  });
});
