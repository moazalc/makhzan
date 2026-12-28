import { perMain } from "../helpers/rates";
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

// ---------------------------------------------------------------------------
// THE acceptance test for Phase 3.5 (spec §3.5.2, §3.5.13).
//
// The bug: `receivePurchaseOrder` blended a PO-currency unit cost into
// `Product.costPrice` with no conversion, so a $10 part and a 95 LYD part
// averaged to 54 — a number in no currency, and a margin wrong by roughly the
// exchange rate and by a different factor every time the dinar moved.
//
// The worked example, which is the whole phase in one number: 100 filters at
// $10, $200 freight, 1,500 LYD customs, rate 9. The truth is $13.67 (123 LYD) per unit.
// ---------------------------------------------------------------------------

const on = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** So many dinars to the dollar, from `day`. */
function putRate(day: string, perDollar: string) {
  return prisma.currencyRate.create({
    data: { currency: "LYD", effectiveFrom: on(day), rateToMain: perMain(perDollar) },
  });
}

async function setup() {
  const [vendor, product, warehouse, category] = await Promise.all([
    makeThirdParty(),
    makeProduct(),
    makeWarehouse(),
    prisma.expenseCategory.create({ data: { name: "شحن" } }),
  ]);
  return {
    vendorId: vendor.id,
    productId: product.id,
    warehouseId: warehouse.id,
    categoryId: category.id,
  };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** A confirmed PO, invoiced and validated — the state landed costs need. */
async function purchase(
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
  return { order, invoice };
}

async function receiveAll(orderId: string, s: Setup) {
  const outstanding = (await getOrderReceivables(orderId)).filter((r) => Number(r.remaining) > 0);
  return receivePurchaseOrder({
    orderId,
    lines: outstanding.map((r) => ({
      productId: r.productId,
      warehouseId: s.warehouseId,
      quantity: r.remaining,
    })),
  });
}

const costOf = async (productId: string) =>
  (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).costPriceMain;

describe("costing in the main currency", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
    await putRate("2020-01-01", "9");
  });

  it("the §3.5.2 worked example lands at $13.67 per unit", async () => {
    const s = await setup();
    const { order, invoice } = await purchase(s, {
      currency: "USD",
      unitPrice: "10",
      quantity: "100",
    });

    // A dollar invoice is worth itself.
    const inv = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(inv.rateToMain!.equals(dec(1))).toBe(true);
    expect(inv.subtotal.equals(dec(1000))).toBe(true);
    expect(inv.subtotalMain!.equals(dec(1000))).toBe(true);

    // Freight quoted in USD, customs quoted in LYD — on the same shipment, each
    // valued at its own rate. The customs bill is stored as the
    // 1,500 LYD it actually is, not converted into the invoice's dollars.
    const landed = await createLandedCost({
      invoiceId: invoice.id,
      lines: [
        { label: "Freight", categoryId: s.categoryId, amount: "200", currency: "USD" },
        { label: "Customs", categoryId: s.categoryId, amount: "1500", currency: "LYD", perMain: "9" },
      ],
    });

    const lines = await prisma.landedCostLine.findMany({
      where: { landedCostId: landed.id },
      orderBy: { label: "asc" },
    });
    const customs = lines.find((l) => l.label === "Customs")!;
    expect(customs.currency).toBe("LYD");
    expect(customs.rateToMain!.equals(perMain(9))).toBe(true);
    expect(customs.amountMain!.equals(dec("166.67"))).toBe(true);

    const receipt = await receiveAll(order.id, s);
    // (1,000 + 200 + 166.67) / 1,000.
    expect(receipt.landedRateMain!.equals(dec("1.36667"))).toBe(true);
    // And the rate it costed at is frozen onto the receipt itself.
    expect(receipt.rateToMain!.equals(dec(1))).toBe(true);

    // 10 × 1.36667: the 123 LYD the business would write down by hand, at 9.
    expect((await costOf(s.productId))!.equals(dec("13.6667"))).toBe(true);
  });

  it("a later local purchase averages two dollar costs, not two currencies", async () => {
    const s = await setup();

    const first = await purchase(s, { currency: "USD", unitPrice: "10", quantity: "100" });
    await receiveAll(first.order.id, s);
    expect((await costOf(s.productId))!.equals(dec("10"))).toBe(true); // no landed costs

    // The same part bought locally at 95 LYD. Before Phase 3.5 this averaged
    // 10 and 95 into 52.5 — dollars and dinars added together.
    const second = await purchase(s, { currency: "LYD", unitPrice: "95", quantity: "100" });
    await receiveAll(second.order.id, s);

    // 95 LYD at 9 is $10.555556; averaged with $10.
    expect((await costOf(s.productId))!.equals(dec("10.277778"))).toBe(true);
  });

  it("costs at the PO's frozen rate, not the rate on the day the goods land", async () => {
    const s = await setup();
    const { order } = await purchase(s, { currency: "USD", unitPrice: "10", quantity: "100" });

    // The dinar moves between the deal and the delivery. What was owed did not.
    await putRate("2026-07-31", "12");
    await receiveAll(order.id, s);

    expect((await costOf(s.productId))!.equals(dec("10"))).toBe(true);
  });

  it("a rate recorded later never restates a document's frozen value", async () => {
    const s = await setup();
    const { invoice } = await purchase(s, { currency: "LYD", unitPrice: "10", quantity: "100" });
    const before = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });

    await putRate("2026-07-31", "12");

    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(after.rateToMain!.equals(before.rateToMain!)).toBe(true);
    expect(after.subtotalMain!.equals(before.subtotalMain!)).toBe(true);
    expect(after.totalMain!.equals(before.totalMain!)).toBe(true);
  });

  it("refuses a purchase order in a currency with no rate on file", async () => {
    const s = await setup();
    await prisma.currencyRate.deleteMany();

    // The alternative is a silent 1: a 1,000 dinar order booked as $1,000.
    await expect(
      purchase(s, { currency: "LYD", unitPrice: "10", quantity: "100" }),
    ).rejects.toMatchObject({ code: "NO_RATE" });
  });
});
