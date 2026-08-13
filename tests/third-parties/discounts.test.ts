import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeProduct, makeThirdParty } from "../helpers/fixtures";
import {
  confirmOrder,
  createInvoiceFromOrder,
  createInvoiceFromPO,
  createOrder,
  createPurchaseOrder,
  validateInvoice,
  validateVendorInvoice,
} from "@/modules/invoices/service";
import { effectiveRate, getPartyDiscounts } from "@/modules/third-parties/discounts";

// ---------------------------------------------------------------------------
// Discounts given and received, per party.
//
// The figure is derived as `gross − subtotal`, which is the only way to count
// the two discount levels that cannot double-count or miss one. What makes that
// fragile is that `subtotal` is a sum of PER-LINE rounded nets: a gross computed
// at full precision would sit cents away from it and report a discount on an
// invoice that had none. The rounding test is the one that catches that.
//
// The other claim under test is scope: drafts, cancellations and credit notes
// are all excluded, and each of them would inflate the figure in a different
// way if it leaked in.
// ---------------------------------------------------------------------------

const n = (d: unknown) => Number(String(d));

const line = (
  productId: string,
  quantity: string,
  unitPrice: string,
  discountPct = "0",
) => [{ productId, description: "Part", quantity, unitPrice, discountPct, taxRate: "0" }];

async function makeSale(
  customerId: string,
  productId: string,
  lines: ReturnType<typeof line>,
  discountPct = "0",
  currency: "LYD" | "USD" = "LYD",
) {
  const order = await createOrder({ customerId, currency, discountPct, lines });
  await confirmOrder(order.id);
  const draft = await createInvoiceFromOrder(order.id);
  return validateInvoice(draft.id);
}

async function makePurchase(
  vendorId: string,
  productId: string,
  lines: ReturnType<typeof line>,
  discountPct = "0",
) {
  const order = await createPurchaseOrder({
    customerId: vendorId,
    currency: "LYD",
    discountPct,
    lines,
  });
  await confirmOrder(order.id);
  const draft = await createInvoiceFromPO(order.id);
  return validateVendorInvoice(draft.id, `V-${Date.now()}${Math.random()}`);
}

describe("getPartyDiscounts", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("counts a line discount", async () => {
    const [party, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    // 10 × 100 = 1,000 list; 10% off each line → 900 billed.
    await makeSale(party.id, product.id, line(product.id, "10", "100", "10"));

    const discounts = await getPartyDiscounts({ partyId: party.id });

    expect(discounts.given).toHaveLength(1);
    expect(n(discounts.given[0].gross)).toBe(1000);
    expect(n(discounts.given[0].discount)).toBe(100);
    expect(n(discounts.given[0].net)).toBe(900);
    expect(discounts.given[0].invoiceCount).toBe(1);
  });

  it("counts a line discount and a document discount together, exactly once", async () => {
    const [party, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    // 1,000 list → 10% line → 900 → 5% document → 855 billed. The concession is
    // 145, and neither level may be counted on its own or added twice.
    await makeSale(party.id, product.id, line(product.id, "10", "100", "10"), "5");

    const discounts = await getPartyDiscounts({ partyId: party.id });

    expect(n(discounts.given[0].gross)).toBe(1000);
    expect(n(discounts.given[0].net)).toBe(855);
    expect(n(discounts.given[0].discount)).toBe(145);
  });

  it("reports no discount on an invoice that had none, despite per-line rounding", async () => {
    const [party, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    // Each line is 1.1 × 33.33 = 36.663, which `lineAmounts` rounds DOWN to
    // 36.66 before storing — so `subtotal` is 73.32 while the same arithmetic at
    // full precision is 73.326. A gross computed without the per-line rounding
    // would read that 0.006 as a discount and put this party on a panel it does
    // not belong on. Two lines, so the drift is visible rather than a half-cent.
    await makeSale(party.id, product.id, [
      { productId: product.id, description: "A", quantity: "1.1", unitPrice: "33.33", discountPct: "0", taxRate: "0" },
      { productId: product.id, description: "B", quantity: "1.1", unitPrice: "33.33", discountPct: "0", taxRate: "0" },
    ]);

    const discounts = await getPartyDiscounts({ partyId: party.id });

    // Nothing was conceded, so the side is empty rather than showing 0.00.
    expect(discounts.given).toHaveLength(0);
  });

  it("separates what we gave from what the party gave us", async () => {
    const [party, product] = await Promise.all([
      makeThirdParty({ isCustomer: true, isVendor: true }),
      makeProduct(),
    ]);
    await makeSale(party.id, product.id, line(product.id, "10", "100", "10"));
    await makePurchase(party.id, product.id, line(product.id, "10", "50"), "20");

    const discounts = await getPartyDiscounts({ partyId: party.id });

    // Given on the sale: 100. Received on the purchase: 500 gross → 400 net.
    expect(n(discounts.given[0].discount)).toBe(100);
    expect(n(discounts.received[0].discount)).toBe(100);
    expect(n(discounts.received[0].gross)).toBe(500);
    // Never netted against each other, the same rule the statement follows.
    expect(discounts.given).toHaveLength(1);
    expect(discounts.received).toHaveLength(1);
  });

  it("keeps each currency in its own position and never totals them", async () => {
    const [party, lyd, usd] = await Promise.all([
      makeThirdParty(),
      makeProduct(),
      makeProduct({ currency: "USD" }),
    ]);
    await makeSale(party.id, lyd.id, line(lyd.id, "10", "100", "10"));
    await makeSale(party.id, usd.id, line(usd.id, "10", "20", "50"), "0", "USD");

    const discounts = await getPartyDiscounts({ partyId: party.id });

    expect(discounts.given.map((p) => p.currency)).toEqual(["LYD", "USD"]);
    expect(n(discounts.given[0].discount)).toBe(100);
    expect(n(discounts.given[1].discount)).toBe(100);
  });

  it("narrows with the statement toolbar's currency and direction filters", async () => {
    // The card reads the same toolbar as the statement blocks above it. If it
    // ignored these, a statement filtered to USD would sit above a discounts
    // card still showing dinars — one screen contradicting itself.
    const [party, lyd, usd] = await Promise.all([
      makeThirdParty({ isCustomer: true, isVendor: true }),
      makeProduct(),
      makeProduct({ currency: "USD" }),
    ]);
    await makeSale(party.id, lyd.id, line(lyd.id, "10", "100", "10"));
    await makeSale(party.id, usd.id, line(usd.id, "10", "20", "50"), "0", "USD");
    await makePurchase(party.id, lyd.id, line(lyd.id, "10", "50"), "20");

    const usdOnly = await getPartyDiscounts({ partyId: party.id, currency: ["USD"] });
    expect(usdOnly.given.map((p) => p.currency)).toEqual(["USD"]);
    expect(usdOnly.received).toHaveLength(0);

    // RECEIVABLE is the sales side; the purchase discount drops out.
    const owed = await getPartyDiscounts({ partyId: party.id, direction: "RECEIVABLE" });
    expect(owed.given).toHaveLength(2);
    expect(owed.received).toHaveLength(0);

    // PAYABLE is the mirror.
    const owing = await getPartyDiscounts({ partyId: party.id, direction: "PAYABLE" });
    expect(owing.given).toHaveLength(0);
    expect(n(owing.received[0].discount)).toBe(100);
  });

  it("ignores a draft invoice — an uncommitted discount is not a concession", async () => {
    const [party, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    const order = await createOrder({
      customerId: party.id,
      currency: "LYD",
      discountPct: "0",
      lines: line(product.id, "10", "100", "10"),
    });
    await confirmOrder(order.id);
    await createInvoiceFromOrder(order.id); // left DRAFT

    const discounts = await getPartyDiscounts({ partyId: party.id });

    expect(discounts.given).toHaveLength(0);
  });

  it("ignores a cancelled invoice", async () => {
    const [party, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    const invoice = await makeSale(party.id, product.id, line(product.id, "10", "100", "10"));
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { status: "CANCELLED" },
    });

    const discounts = await getPartyDiscounts({ partyId: party.id });

    expect(discounts.given).toHaveLength(0);
  });

  it("restricts to the period, on the invoice date", async () => {
    const [party, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    const older = await makeSale(party.id, product.id, line(product.id, "10", "100", "10"));
    await prisma.invoice.update({
      where: { id: older.id },
      data: { date: new Date("2025-11-02T12:00:00Z") },
    });
    const recent = await makeSale(party.id, product.id, line(product.id, "4", "100", "25"));
    await prisma.invoice.update({
      where: { id: recent.id },
      data: { date: new Date("2026-01-15T12:00:00Z") },
    });

    const inRange = await getPartyDiscounts({
      partyId: party.id,
      from: new Date("2026-01-01T00:00:00Z"),
      to: new Date("2026-01-31T00:00:00Z"),
    });

    // Only the January invoice: 400 list, 25% off → 100 conceded, one invoice.
    expect(n(inRange.given[0].discount)).toBe(100);
    expect(inRange.given[0].invoiceCount).toBe(1);

    const all = await getPartyDiscounts({ partyId: party.id, to: new Date("2026-06-01") });
    expect(all.given[0].invoiceCount).toBe(2);
  });

  it("keeps an undiscounted invoice in the gross, so the rate is not overstated", async () => {
    const [party, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    await makeSale(party.id, product.id, line(product.id, "10", "100", "10"));
    await makeSale(party.id, product.id, line(product.id, "10", "100")); // no discount

    const discounts = await getPartyDiscounts({ partyId: party.id });

    // 100 conceded on 2,000 of list price — 5%, not the 10% the discounted
    // invoice alone would suggest.
    expect(n(discounts.given[0].gross)).toBe(2000);
    expect(n(discounts.given[0].discount)).toBe(100);
    expect(discounts.given[0].invoiceCount).toBe(2);
    expect(effectiveRate(discounts.given[0])).toBeCloseTo(5);
  });

  it("returns empty sides for a party with no invoices", async () => {
    const party = await makeThirdParty();
    const discounts = await getPartyDiscounts({ partyId: party.id });

    expect(discounts.given).toEqual([]);
    expect(discounts.received).toEqual([]);
  });
});
