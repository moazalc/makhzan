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
import {
  countPriceDrift,
  getRepriceCandidates,
  getShipmentPricing,
  repriceProducts,
} from "@/modules/products/reprice";

// ---------------------------------------------------------------------------
// Prices are USD (Phase 1c): every cost below is a USD purchase, so the cost
// the margins read (`costPriceUsd`) is the dollar figure that was typed.
//
// Repricing: the rule ("cost + 30%") lives on the PRODUCT, and prices move only
// when a human applies them.
//
// The invariant the whole design rests on — and the first test below — is that
// receiving goods changes cost and NOTHING else. A wrong exchange rate typed by
// a warehouse clerk has to reach a person before it reaches a customer quote.
// ---------------------------------------------------------------------------

const on = (day: string) => new Date(`${day}T00:00:00.000Z`);

async function setup() {
  const [vendor, warehouse] = await Promise.all([makeThirdParty(), makeWarehouse()]);
  return { vendorId: vendor.id, warehouseId: warehouse.id };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** Buy and receive, which is the only way a product gets a cost. */
async function buyAndReceive(
  s: Setup,
  productId: string,
  { currency = "USD", unitPrice, quantity }: { currency?: "LYD" | "USD"; unitPrice: string; quantity: string },
) {
  const order = await createPurchaseOrder({
    customerId: s.vendorId,
    currency,
    discountPct: "0",
    lines: [
      { productId, description: "Part", quantity, unitPrice, discountPct: "0", taxRate: "0" },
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
  return { order, invoice };
}

const reload = (id: string) => prisma.product.findUniqueOrThrow({ where: { id } });

async function setDefaults(bulk: string, retail: string) {
  await prisma.appSettings.upsert({
    where: { id: "app" },
    update: { defaultBulkMarginPct: dec(bulk), defaultRetailMarginPct: dec(retail) },
    create: { id: "app", defaultBulkMarginPct: dec(bulk), defaultRetailMarginPct: dec(retail) },
  });
}

describe("repricing", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
    await prisma.exchangeRate.create({
      data: { currency: "USD", effectiveFrom: on("2020-01-01"), rateToBase: dec("9") },
    });
  });

  describe("receiving does not move prices", () => {
    it("leaves the selling prices untouched when goods arrive", async () => {
      const s = await setup();
      const product = await makeProduct({ currency: "USD", sellPrice: dec(130), retailPrice: dec(150) });
      await setDefaults("25", "40");

      await buyAndReceive(s, product.id, { unitPrice: "100", quantity: "50" });

      const after = await reload(product.id);
      // Cost moved…
      expect(after.costPriceUsd!.equals(dec(100))).toBe(true);
      // …and the prices did not. THIS is the guard: a fat-fingered rate on the
      // purchase must not become a wrong shelf price with nobody looking.
      expect(after.sellPrice!.equals(dec(130))).toBe(true);
      expect(after.retailPrice!.equals(dec(150))).toBe(true);
    });
  });

  describe("getShipmentPricing", () => {
    it("lists what landed, with the shipment's cost and the suggested prices", async () => {
      const s = await setup();
      const product = await makeProduct({ currency: "USD", sellPrice: dec(130), retailPrice: dec(150) });
      await setDefaults("25", "40");

      const { invoice } = await buyAndReceive(s, product.id, {
        unitPrice: "100",
        quantity: "50",
      });

      const [row] = await getShipmentPricing(invoice.id);
      expect(row.productId).toBe(product.id);
      // No landed costs on this PO, so the vendor's price is the whole cost
      // and the import share is nothing.
      expect(row.receivedQuantity).toBe("50");
      expect(row.purchaseUnitPrice).toBe("100");
      expect(row.purchaseCurrency).toBe("USD");
      // Nothing was added on top, so the landed cost IS the purchase price.
      expect(row.purchaseUnitCostUsd).toBe("100");
      expect(row.costPriceUsd).toBe("100");
      expect(row.sellPrice).toBe("130");
      // No margin of its own — but it is already priced at 130 on a cost of
      // 100, so what is in force is the 30% it is REALLY making, not the app
      // default. Opening on the default would have the screen propose dropping
      // a working price to 125 for no reason anyone asked for.
      expect(row.bulkMarginPct).toBe("30");
      expect(row.retailMarginPct).toBe("50");
      // Still flagged as not the product's OWN policy, so the box can say where
      // the number came from.
      expect(row.usingDefaultBulk).toBe(true);
      // Which means the suggestion is the price it already has: nothing to do.
      expect(row.suggestedSellPrice).toBe("130");
      expect(row.suggestedRetailPrice).toBe("150");
      expect(row.drifted).toBe(false);
      expect(row.skip).toBeNull();
    });

    it("falls back to the app default only when there is no price to read", async () => {
      const s = await setup();
      const product = await makeProduct(); // no prices at all
      await setDefaults("25", "40");

      const { invoice } = await buyAndReceive(s, product.id, {
        unitPrice: "100",
        quantity: "10",
      });

      const [row] = await getShipmentPricing(invoice.id);
      expect(row.bulkMarginPct).toBe("25");
      expect(row.suggestedSellPrice).toBe("125");
      // An unpriced product genuinely does need attention.
      expect(row.drifted).toBe(true);
    });

    it("opening the screen and applying without edits changes nothing", async () => {
      const s = await setup();
      const product = await makeProduct({ currency: "USD", sellPrice: dec(130), retailPrice: dec(150) });
      await setDefaults("25", "40");
      const { invoice } = await buyAndReceive(s, product.id, {
        unitPrice: "100",
        quantity: "10",
      });

      // What the table submits when every box is left exactly as it opened.
      const rows = await getShipmentPricing(invoice.id);
      await repriceProducts(
        rows.map((r) => ({
          productId: r.productId,
          bulkMarginPct: r.bulkMarginPct,
          retailMarginPct: r.retailMarginPct,
        })),
      );

      // The load-bearing property: reviewing is not editing. Before the implied
      // fallback this rewrote the whole price list down to cost + the default.
      const after = await reload(product.id);
      expect(after.sellPrice!.equals(dec(130))).toBe(true);
      expect(after.retailPrice!.equals(dec(150))).toBe(true);
    });

    it("splits the shipment cost into the vendor's price and the import uplift", async () => {
      const s = await setup();
      const category = await prisma.expenseCategory.create({ data: { name: "شحن" } });
      const product = await makeProduct();

      // 100 parts at $100 = $10,000 goods, plus $2,000 of freight → a landed
      // rate of 1.2, so each unit costs $120 with $20 of that being import.
      const order = await createPurchaseOrder({
        customerId: s.vendorId,
        currency: "USD",
        discountPct: "0",
        lines: [
          {
            productId: product.id,
            description: "Part",
            quantity: "100",
            unitPrice: "100",
            discountPct: "0",
            taxRate: "0",
          },
        ],
      });
      await confirmOrder(order.id);
      const invoice = await createInvoiceFromPO(order.id);
      await validateVendorInvoice(invoice.id, `V-${order.ref}`);
      await createLandedCost({
        invoiceId: invoice.id,
        lines: [
          {
            label: "Freight",
            categoryId: category.id,
            amount: "2000",
            currency: "USD",
            exchangeRate: "9",
          },
        ],
      });
      const outstanding = (await getOrderReceivables(order.id)).filter(
        (r) => Number(r.remaining) > 0,
      );
      await receivePurchaseOrder({
        orderId: order.id,
        lines: outstanding.map((r) => ({
          productId: r.productId,
          warehouseId: s.warehouseId,
          quantity: r.remaining,
        })),
      });

      const [row] = await getShipmentPricing(invoice.id);
      // "The part cost 100 and import added 20" is a different conversation
      // from "it cost 120", and only the first says which lever moved.
      expect(row.purchaseUnitPrice).toBe("100");
      // All-in: the vendor's 100 plus its share of the freight.
      expect(row.purchaseUnitCostUsd).toBe("120");
      expect(row.costPriceUsd).toBe("120");
    });

    it("shows the vendor's price in the ORDER's currency, never converted", async () => {
      const s = await setup();
      const category = await prisma.expenseCategory.create({ data: { name: "شحن" } });
      const product = await makeProduct();

      // The shape that produced the confusing screen: a USD purchase order with
      // dollar freight on top. 50 parts at $23 → 10,350 LYD of goods, plus
      // $1,000 (9,000 LYD) of freight → landed rate 1.8696, so a unit lands at
      // 207 x 1.8696 = 387, of which 180 is import.
      const order = await createPurchaseOrder({
        customerId: s.vendorId,
        currency: "USD",
        discountPct: "0",
        lines: [
          {
            productId: product.id,
            description: "Part",
            quantity: "50",
            unitPrice: "23",
            discountPct: "0",
            taxRate: "0",
          },
        ],
      });
      await confirmOrder(order.id);
      const invoice = await createInvoiceFromPO(order.id);
      await validateVendorInvoice(invoice.id, `V-${order.ref}`);
      await createLandedCost({
        invoiceId: invoice.id,
        lines: [
          {
            label: "Freight",
            categoryId: category.id,
            amount: "1000",
            currency: "USD",
            exchangeRate: "9",
          },
        ],
      });
      const outstanding = (await getOrderReceivables(order.id)).filter(
        (r) => Number(r.remaining) > 0,
      );
      await receivePurchaseOrder({
        orderId: order.id,
        lines: outstanding.map((r) => ({
          productId: r.productId,
          warehouseId: s.warehouseId,
          quantity: r.remaining,
        })),
      });

      const [row] = await getShipmentPricing(invoice.id);
      // 23, not 207. Converting the vendor's price into base was arithmetically
      // right and completely unreadable: a $23 part appeared as "207" on a
      // screen full of dinars, matching nothing on the Items tab.
      expect(row.purchaseUnitPrice).toBe("23");
      expect(row.purchaseCurrency).toBe("USD");
      // The landed cost is the ALL-IN figure in USD: the vendor's $23 plus its
      // $20 share of the $1,000 freight over 50 units.
      expect(row.purchaseUnitCostUsd).toBe("43");
      // Same number, because this is the first purchase of this part: the
      // moving average has nothing else to blend with yet.
      // (stored to six places, so the landed rate's rounding shows: 42.999995)
      expect(Number(row.costPriceUsd)).toBeCloseTo(43, 4);
    });

    it("suggests USD prices from USD cost", async () => {
      const s = await setup();
      const product = await makeProduct();
      await setDefaults("30", "50");

      // $10 landed. A 30% margin on that is $13 — not the 117 dinars the old
      // LYD basis suggested.
      const { invoice } = await buyAndReceive(s, product.id, {
        currency: "USD",
        unitPrice: "10",
        quantity: "20",
      });

      const [row] = await getShipmentPricing(invoice.id);
      expect(row.costPriceUsd).toBe("10");
      expect(row.suggestedSellPrice).toBe("13");
    });

    it("rounds a USD suggestion to cents, not whole dollars", async () => {
      const s = await setup();
      const product = await makeProduct();
      await buyAndReceive(s, product.id, { unitPrice: "1.20", quantity: "10" });

      const { rows } = await getRepriceCandidates({});
      const row = rows.find((r) => r.productId === product.id)!;
      expect(row.costPriceUsd).toBe("1.2");
      // $1.20 at 30% is $1.56 — whole-unit rounding would have said $2.
      await repriceProducts([{ productId: product.id, bulkMarginPct: "30" }]);
      expect((await reload(product.id)).sellPrice!.toString()).toBe("1.56");
    });

    it("separates THIS container's cost from the running average", async () => {
      const s = await setup();
      const product = await makeProduct();

      // Bought once at 100, then a dearer container at 130.
      await buyAndReceive(s, product.id, { unitPrice: "100", quantity: "100" });
      const second = await buyAndReceive(s, product.id, { unitPrice: "130", quantity: "100" });

      const [row] = await getShipmentPricing(second.invoice.id);
      // What THIS container cost…
      expect(row.purchaseUnitCostUsd).toBe("130");
      // …versus what the part is worth now, blended across both. The two
      // columns exist for exactly this gap: pricing off 130 when the shelf is
      // half full of 100s overprices, and off 100 when the next container is
      // 130 means you cannot restock.
      expect(row.costPriceUsd).toBe("115");
    });

    it("shows only what was actually received, not what was merely ordered", async () => {
      const s = await setup();
      const [received, ordered] = await Promise.all([makeProduct(), makeProduct()]);

      const order = await createPurchaseOrder({
        customerId: s.vendorId,
        currency: "LYD",
        discountPct: "0",
        lines: [received, ordered].map((p) => ({
          productId: p.id,
          description: "Part",
          quantity: "10",
          unitPrice: "100",
          discountPct: "0",
          taxRate: "0",
        })),
      });
      await confirmOrder(order.id);
      const invoice = await createInvoiceFromPO(order.id);
      await validateVendorInvoice(invoice.id, `V-${order.ref}`);
      // Partial receipt: only one of the two products turns up.
      await receivePurchaseOrder({
        orderId: order.id,
        lines: [{ productId: received.id, warehouseId: s.warehouseId, quantity: "10" }],
      });

      const rows = await getShipmentPricing(invoice.id);
      // Goods still in transit have changed no cost, so pricing them would be
      // pricing a guess.
      expect(rows.map((r) => r.productId)).toEqual([received.id]);
    });
  });

  describe("repriceProducts", () => {
    it("stores the margin as policy and applies the prices it implies", async () => {
      const s = await setup();
      const product = await makeProduct({ currency: "USD", sellPrice: dec(130), retailPrice: dec(150) });
      await buyAndReceive(s, product.id, { unitPrice: "100", quantity: "50" });

      const result = await repriceProducts([
        { productId: product.id, bulkMarginPct: "25", retailMarginPct: "40" },
      ]);

      expect(result.updated).toBe(1);
      const after = await reload(product.id);
      expect(after.sellPrice!.equals(dec(125))).toBe(true);
      expect(after.retailPrice!.equals(dec(140))).toBe(true);
      // The rule is remembered, so next container he reviews rather than retypes.
      expect(after.bulkMarginPct!.equals(dec(25))).toBe(true);
      expect(after.retailMarginPct!.equals(dec(40))).toBe(true);
    });

    it("neither writes nor counts an item that would change nothing", async () => {
      const s = await setup();
      const product = await makeProduct({
        currency: "USD",
        sellPrice: dec(130),
        retailPrice: dec(150),
        bulkMarginPct: dec(30),
        retailMarginPct: dec(50),
      });
      await buyAndReceive(s, product.id, { unitPrice: "100", quantity: "5" });
      const before = await reload(product.id);

      const result = await repriceProducts([
        { productId: product.id, bulkMarginPct: "30", retailMarginPct: "50" },
      ]);

      // "N repriced" has to mean N prices moved, not N rows were on screen.
      expect(result.updated).toBe(0);
      expect((await reload(product.id)).updatedAt).toEqual(before.updatedAt);
    });

    it("writes the app default onto a product when the box was left alone", async () => {
      const s = await setup();
      const product = await makeProduct();
      await setDefaults("20", "35");
      await buyAndReceive(s, product.id, { unitPrice: "100", quantity: "10" });

      await repriceProducts([{ productId: product.id }]);

      // Making the implicit explicit at the moment someone actually reviewed it.
      const after = await reload(product.id);
      expect(after.bulkMarginPct!.equals(dec(20))).toBe(true);
      expect(after.sellPrice!.equals(dec(120))).toBe(true);
    });

    it("rounds to the cent rather than inheriting the average's decimals", async () => {
      const s = await setup();
      const product = await makeProduct();
      await buyAndReceive(s, product.id, { unitPrice: "100", quantity: "100" });
      await buyAndReceive(s, product.id, { unitPrice: "130", quantity: "100" });
      expect((await reload(product.id)).costPriceUsd!.equals(dec(115))).toBe(true);

      await repriceProducts([{ productId: product.id, bulkMarginPct: "30" }]);

      // 115 x 1.30 = 149.5 exactly; and a cost with more decimals lands on cents.
      expect((await reload(product.id)).sellPrice!.equals(dec("149.5"))).toBe(true);
    });

    it("skips a product priced by hand, and says so", async () => {
      const s = await setup();
      const product = await makeProduct({ currency: "USD", sellPrice: dec(999), priceLocked: true });
      await buyAndReceive(s, product.id, { unitPrice: "100", quantity: "10" });

      const result = await repriceProducts([
        { productId: product.id, bulkMarginPct: "25" },
      ]);

      // The lock is the user's own earlier instruction; a bulk action sweeping
      // over it is exactly what it exists to prevent.
      expect(result.updated).toBe(0);
      expect(result.skipped).toEqual([{ productId: product.id, reason: "LOCKED" }]);
      expect((await reload(product.id)).sellPrice!.equals(dec(999))).toBe(true);
    });

    it("applying switches the product to USD", async () => {
      const s = await setup();
      // Listed in dinars, as every product was before 1c.
      const product = await makeProduct({ currency: "LYD", sellPrice: dec(900) });
      await buyAndReceive(s, product.id, { unitPrice: "10", quantity: "10" });

      const result = await repriceProducts([
        { productId: product.id, bulkMarginPct: "30", retailMarginPct: "50" },
      ]);

      expect(result.updated).toBe(1);
      const after = await reload(product.id);
      expect(after.currency).toBe("USD");
      expect(after.sellPrice!.equals(dec(13))).toBe(true);
      expect(after.retailPrice!.equals(dec(15))).toBe(true);
    });

    it("moves a USD-priced product with a no-change margin only when something differs", async () => {
      const s = await setup();
      // Already USD at exactly the policy: applying again is a no-op, so the
      // switch to USD is what counts as a change for the LYD one above.
      const product = await makeProduct({
        currency: "USD",
        sellPrice: dec(13),
        retailPrice: dec(15),
        bulkMarginPct: dec(30),
        retailMarginPct: dec(50),
      });
      await buyAndReceive(s, product.id, { unitPrice: "10", quantity: "10" });

      const result = await repriceProducts([
        { productId: product.id, bulkMarginPct: "30", retailMarginPct: "50" },
      ]);
      expect(result.updated).toBe(0);
    });

    it("refuses a product that has never been purchased", async () => {
      const product = await makeProduct();

      const result = await repriceProducts([
        { productId: product.id, bulkMarginPct: "25" },
      ]);

      expect(result.skipped).toEqual([{ productId: product.id, reason: "NO_COST" }]);
    });

    it("records one audit row for the whole action, not one per product", async () => {
      const s = await setup();
      const [a, b] = await Promise.all([makeProduct(), makeProduct()]);
      await buyAndReceive(s, a.id, { unitPrice: "100", quantity: "10" });
      await buyAndReceive(s, b.id, { unitPrice: "200", quantity: "10" });

      await repriceProducts([
        { productId: a.id, bulkMarginPct: "25", retailMarginPct: "40" },
        { productId: b.id, bulkMarginPct: "25", retailMarginPct: "40" },
      ]);

      const rows = await prisma.auditLog.findMany({ where: { action: "product.reprice" } });
      expect(rows).toHaveLength(1);
      const meta = rows[0].meta as { updated: number; changes: unknown[] };
      expect(meta.updated).toBe(2);
      expect(meta.changes).toHaveLength(2);
    });
  });

  describe("countPriceDrift / getRepriceCandidates", () => {
    it("counts products whose cost moved after they were priced", async () => {
      const s = await setup();
      const product = await makeProduct();
      await buyAndReceive(s, product.id, { unitPrice: "100", quantity: "100" });
      await repriceProducts([{ productId: product.id, bulkMarginPct: "30", retailMarginPct: "50" }]);

      // Priced and in step.
      expect(await countPriceDrift()).toBe(0);

      // A dearer container lands: cost moves, prices do not follow.
      await buyAndReceive(s, product.id, { unitPrice: "130", quantity: "100" });

      // The safety net for forgetting to press apply.
      expect(await countPriceDrift()).toBe(1);
      const drifted = await getRepriceCandidates({ driftedOnly: true });
      expect(drifted.truncated).toBe(false);
      expect(drifted.rows.map((r) => r.productId)).toEqual([product.id]);
      expect(drifted.rows[0].suggestedSellPrice).toBe("149.5"); // 115 x 1.30
    });

    it("drift compares USD prices with USD cost", async () => {
      const s = await setup();
      // Priced 12 at cost 10 and 30%: the 30% rule says 13, so it has drifted.
      const product = await makeProduct({
        currency: "USD",
        sellPrice: dec(12),
        retailPrice: dec(15),
        bulkMarginPct: dec(30),
        retailMarginPct: dec(50),
      });
      await buyAndReceive(s, product.id, { unitPrice: "10", quantity: "10" });

      expect(await countPriceDrift()).toBe(1);
      const [row] = (await getRepriceCandidates({ driftedOnly: true })).rows;
      expect(row.suggestedSellPrice).toBe("13");
    });

    it("an LYD-listed product with a USD cost counts as drifted until it is repriced", async () => {
      const s = await setup();
      const product = await makeProduct({ currency: "LYD", sellPrice: dec(117) });
      await buyAndReceive(s, product.id, { unitPrice: "10", quantity: "10" });

      expect(await countPriceDrift()).toBe(1);
      await repriceProducts([{ productId: product.id, bulkMarginPct: "30", retailMarginPct: "50" }]);
      expect(await countPriceDrift()).toBe(0);
    });

    it("ignores a hand-priced product — being out of step is the point of the lock", async () => {
      const s = await setup();
      const product = await makeProduct({ currency: "USD", sellPrice: dec(999), priceLocked: true });
      await buyAndReceive(s, product.id, { unitPrice: "100", quantity: "10" });

      expect(await countPriceDrift()).toBe(0);
    });

    it("ignores products with no cost — there is nothing to be out of step with", async () => {
      await makeProduct({ currency: "USD", sellPrice: dec(50) });
      expect(await countPriceDrift()).toBe(0);
    });
  });
});
