import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { dec, makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { getProductPulse } from "@/modules/warehouses/product-pulse";
import { getLastProductPurchase } from "@/modules/invoices/service";
import {
  PriceTile,
  StockTile,
  priceMargin,
  weeksOfCover,
} from "@/modules/products/components/product-overview";

// ---------------------------------------------------------------------------
// The product page's Overview (2026-09-22 redesign). What is pinned:
//
//   1. "Sold lately" is units that LEFT THE SHELF, net of what customers sent
//      back — read off the stock ledger, never a purchase or a transfer.
//   2. "Last bought" is the newest real purchase at the price actually paid;
//      a draft is not a purchase and a sale is not buying.
//   3. The margin under a price is over cost, both in dollars: a price listed
//      in another currency is restated at today's rate, and with no rate the
//      margin is unknown rather than dinars over dollars.
//   4. The stock tile writes out where the stock is, rather than hiding it
//      behind a hover a phone cannot do.
// ---------------------------------------------------------------------------

const NOW = new Date("2026-09-22T10:00:00.000Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

describe("weeksOfCover", () => {
  it("divides what is on hand by the recent weekly rate", () => {
    // 90 sold in 90 days is 7 a week; 14 on hand is two weeks.
    expect(weeksOfCover(14, 90, 90)).toBeCloseTo(2);
  });

  it("has no answer without stock or without sales", () => {
    expect(weeksOfCover(0, 90, 90)).toBeNull();
    expect(weeksOfCover(14, 0, 90)).toBeNull();
  });
});

describe("priceMargin", () => {
  it("is over cost, and restates a foreign price at the rate first", () => {
    // 130 on 100 is 30% over cost.
    expect(priceMargin({ price: dec(130), rate: dec(1), cost: dec(100) })).toMatchObject({
      kind: "known",
      belowCost: false,
    });
    const listedInDinars = priceMargin({ price: dec(150), rate: dec("0.2"), cost: dec(20) });
    // 150 dinars at 5 is $30 on a $20 cost: 50%, not 650%.
    expect(listedInDinars.kind === "known" && listedInDinars.pct.toNumber()).toBe(50);
  });

  it("flags a price under cost, and admits what it cannot know", () => {
    expect(priceMargin({ price: dec(90), rate: dec(1), cost: dec(100) })).toMatchObject({
      kind: "known",
      belowCost: true,
    });
    expect(priceMargin({ price: dec(30), rate: null, cost: dec(100) }).kind).toBe("noRate");
    expect(priceMargin({ price: dec(30), rate: dec(1), cost: null }).kind).toBe("noCost");
    expect(priceMargin({ price: null, rate: dec(1), cost: dec(100) }).kind).toBe("noPrice");
  });
});

describe("product pulse and last purchase", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  async function move(
    productId: string,
    warehouseId: string,
    type: "SALE_OUT" | "SALE_RETURN_IN" | "PURCHASE_IN" | "TRANSFER_OUT",
    qtyDelta: number,
    createdAt: Date,
  ) {
    await prisma.stockMovement.create({
      data: { productId, warehouseId, type, qtyDelta: dec(qtyDelta), qtyAfter: dec(0), createdAt },
    });
  }

  it("counts units sold net of returns, from the stock ledger only", async () => {
    const [product, other, warehouse] = await Promise.all([
      makeProduct(),
      makeProduct(),
      makeWarehouse(),
    ]);
    await move(product.id, warehouse.id, "SALE_OUT", -4, daysAgo(200)); // March, outside 90 days
    await move(product.id, warehouse.id, "SALE_OUT", -2, daysAgo(40)); // August
    await move(product.id, warehouse.id, "SALE_OUT", -3, daysAgo(10)); // September
    await move(product.id, warehouse.id, "SALE_RETURN_IN", 1, daysAgo(5)); // September
    await move(product.id, warehouse.id, "PURCHASE_IN", 20, daysAgo(3)); // not a sale
    await move(product.id, warehouse.id, "TRANSFER_OUT", -6, daysAgo(2)); // not a sale
    await move(other.id, warehouse.id, "SALE_OUT", -99, daysAgo(1)); // another part

    const pulse = await getProductPulse(product.id, NOW);

    expect(pulse.soldLately).toBe(4); // 2 + 3 − 1
    expect(pulse.lastSale?.toISOString()).toBe(daysAgo(10).toISOString());
    // From the first month with a sale; the empty months between are zeros.
    expect(pulse.trend.map((p) => [p.month, p.units])).toEqual([
      ["2026-03", 4],
      ["2026-04", 0],
      ["2026-05", 0],
      ["2026-06", 0],
      ["2026-07", 0],
      ["2026-08", 2],
      ["2026-09", 2],
    ]);
    expect(pulse.recent.map((m) => m.type)).toEqual([
      "TRANSFER_OUT",
      "PURCHASE_IN",
      "SALE_RETURN_IN",
      "SALE_OUT",
      "SALE_OUT",
    ]);
  });

  it("is refused without stock access", async () => {
    const product = await makeProduct();
    await asUser(["products:read"]);
    await expect(getProductPulse(product.id, NOW)).rejects.toThrow(ForbiddenError);
  });

  it("returns the newest real purchase, at the price actually paid", async () => {
    const [product, vendor, otherVendor] = await Promise.all([
      makeProduct(),
      makeThirdParty(),
      makeThirdParty(),
    ]);
    let n = 0;
    const invoice = (opts: {
      customerId: string;
      direction: "SALE" | "PURCHASE";
      status: "DRAFT" | "VALIDATED";
      date: Date;
      quantity: number;
      unitPrice: number;
      lineSubtotal: number;
    }) =>
      prisma.invoice.create({
        data: {
          ref: `X${++n}`,
          direction: opts.direction,
          type: "INVOICE",
          status: opts.status,
          customerId: opts.customerId,
          currency: "LYD",
          exchangeRate: dec(1),
          total: dec(opts.lineSubtotal),
          totalBase: dec(opts.lineSubtotal),
          subtotalBase: dec(opts.lineSubtotal),
          date: opts.date,
          lines: {
            create: {
              productId: product.id,
              description: "Part",
              quantity: dec(opts.quantity),
              unitPrice: dec(opts.unitPrice),
              lineSubtotal: dec(opts.lineSubtotal),
              lineTax: dec(0),
              lineTotal: dec(opts.lineSubtotal),
            },
          },
        },
      });

    await invoice({ customerId: otherVendor.id, direction: "PURCHASE", status: "VALIDATED", date: daysAgo(60), quantity: 1, unitPrice: 40, lineSubtotal: 40 });
    // 10 at 50 less 10% — paid 45 each.
    await invoice({ customerId: vendor.id, direction: "PURCHASE", status: "VALIDATED", date: daysAgo(20), quantity: 10, unitPrice: 50, lineSubtotal: 450 });
    await invoice({ customerId: otherVendor.id, direction: "PURCHASE", status: "DRAFT", date: daysAgo(1), quantity: 1, unitPrice: 99, lineSubtotal: 99 });
    await invoice({ customerId: otherVendor.id, direction: "SALE", status: "VALIDATED", date: daysAgo(1), quantity: 1, unitPrice: 80, lineSubtotal: 80 });

    const last = await getLastProductPurchase(product.id);

    expect(last?.vendor.id).toBe(vendor.id);
    expect(Number(last?.unitPrice)).toBe(45);
  });
});

describe("overview tiles", () => {
  it("writes out where the stock is, and marks it low under the minimum", async () => {
    const t = (await getDictionary("en")).products.overview;
    const html = renderToStaticMarkup(
      <StockTile
        onHand={6}
        unitLabel="Piece"
        minStock={10}
        maxStock={null}
        warehouses={[
          { id: "a", name: "Main store", quantity: 4 },
          { id: "b", name: "Yard", quantity: 2 },
          { id: "c", name: "Empty branch", quantity: 0 },
        ]}
        href="/x"
        locale="en"
        t={t}
      />,
    );
    expect(html).toContain("Main store");
    expect(html).toContain("Yard");
    expect(html).not.toContain("Empty branch");
    expect(html).toContain("Low");
    expect(html).toContain("Min 10");
  });

  it("says when a price has fallen below cost, and shows the target beside a healthy one", async () => {
    const t = (await getDictionary("en")).products.overview;
    const html = renderToStaticMarkup(
      <PriceTile
        currency="LYD"
        retail={{ price: dec(130), margin: priceMargin({ price: dec(130), rate: dec(1), cost: dec(100) }) }}
        bulk={{ price: dec(90), margin: priceMargin({ price: dec(90), rate: dec(1), cost: dec(100) }) }}
        targets={{ retail: dec(35), bulk: dec(20) }}
        locked
        locale="en"
        t={t}
      />,
    );
    expect(html).toContain("30% on cost");
    expect(html).toContain("target 35%");
    expect(html).toContain("Below cost");
    expect(html).toContain("Price set by hand");
  });
});
