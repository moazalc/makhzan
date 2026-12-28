import { perMain } from "../helpers/rates";
import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { setJournalMode } from "../helpers/ledger";
import { dec, makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { createAccount } from "@/modules/banking/service";
import { applyMovement } from "@/modules/warehouses/service";
import {
  confirmOrder,
  createInvoiceFromPO,
  createLandedCost,
  createPurchaseOrder,
  deleteLandedCost,
  getLandedCost,
  getLandedCosts,
  payLandedCost,
  receivePurchaseOrder,
  updateLandedCost,
  validateVendorInvoice,
} from "@/modules/invoices/service";

// ---------------------------------------------------------------------------
// Books 3d: a landed cost stays editable after the goods are received. A change
// made once there is a receipt writes a LandedCostAdjustment: the signed USD
// difference, split between stock still on hand (raising the USD average) and
// cost of goods sold. The journal loader comes later, so the mode stays OFF.
//
// The numbers: a USD order for 10 units at $10 (subtotal $100), USD rate 10, so
// a unit's net is $10 in USD and a $100 freight bill doubles it.
// ---------------------------------------------------------------------------

const str = (v: Prisma.Decimal | null | undefined) => (v == null ? null : v.toFixed(2));
const day = 86_400_000;

async function setup() {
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
    lines: [
      { productId: product.id, description: "Filter", quantity: "10", unitPrice: "10", discountPct: "0", taxRate: "0" },
    ],
  });
  await confirmOrder(order.id);
  const invoice = await createInvoiceFromPO(order.id);
  await validateVendorInvoice(invoice.id, "V-1");
  return {
    orderId: order.id,
    invoiceId: invoice.id,
    productId: product.id,
    warehouseId: warehouse.id,
    categoryId: category.id,
  };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const freight = (s: Setup, amount: string) => [
  { label: "Freight", categoryId: s.categoryId, amount, currency: "USD" as const },
];

const receive = (s: Setup, quantity: string) =>
  receivePurchaseOrder({
    orderId: s.orderId,
    lines: [{ productId: s.productId, warehouseId: s.warehouseId, quantity }],
  });

const sell = (s: Setup, quantity: string) =>
  prisma.$transaction((tx) =>
    applyMovement(tx, {
      productId: s.productId,
      warehouseId: s.warehouseId,
      type: "SALE_OUT",
      qtyDelta: dec(quantity).negated(),
      sourceType: "TEST",
      sourceId: "sale",
    }),
  );

const costMain = async (s: Setup) =>
  (await prisma.product.findUniqueOrThrow({ where: { id: s.productId } })).costPriceMain;

const adjustments = (invoiceId: string) =>
  prisma.landedCostAdjustment.findMany({
    where: { invoiceId },
    include: { lines: true },
    orderBy: { createdAt: "asc" },
  });

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await setJournalMode("OFF");
  await prisma.currencyRate.create({
    data: { currency: "LYD", effectiveFrom: new Date(Date.now() - 3_600_000), rateToMain: perMain("10") },
  });
});

describe("late landed costs", () => {
  it("create after a full receipt splits on hand and sold", async () => {
    const s = await setup();
    await receive(s, "10");
    expect(str(await costMain(s))).toBe("10.00");
    await sell(s, "6");

    const sent = new Date(Date.now() - 20 * day);
    const lc = await createLandedCost({ invoiceId: s.invoiceId, date: sent.toISOString(), lines: freight(s, "100") });

    const row = await prisma.landedCost.findUniqueOrThrow({ where: { id: lc.id } });
    expect(Math.abs(row.date.getTime() - Date.now())).toBeLessThan(60_000);

    const [adj] = await adjustments(s.invoiceId);
    expect(adj.kind).toBe("CREATE");
    expect(adj.landedCostId).toBe(lc.id);
    expect(str(adj.deltaMain)).toBe("100.00");
    expect(str(adj.transitMain)).toBe("100.00");
    expect(str(adj.remainderMain)).toBe("0.00");
    expect(adj.lines).toHaveLength(1);
    const line = adj.lines[0];
    expect(line.receivedQty.toString()).toBe("10");
    expect(line.onHandQty.toString()).toBe("4");
    expect(line.productOnHand.toString()).toBe("4");
    expect(str(line.shareMain)).toBe("100.00");
    expect(str(line.stockMain)).toBe("40.00");
    expect(str(line.cogsMain)).toBe("60.00");
    expect(str(line.avgBeforeMain)).toBe("10.00");
    expect(str(line.avgAfterMain)).toBe("20.00");
    expect(str(await costMain(s))).toBe("20.00");

    const doc = await getLandedCost(lc.id);
    expect(doc?.received).toBe(true);
    expect(doc && "locked" in doc).toBe(false);
    expect(doc?.adjustments).toHaveLength(1);
    expect(doc?.adjustments[0].lines[0]).toMatchObject({ onHandQty: "4", stockMain: "40", cogsMain: "60" });
    const summary = await getLandedCosts(s.invoiceId);
    expect(summary?.received).toBe(true);
    expect(summary && "locked" in summary).toBe(false);
  });

  it("create before any receipt writes no adjustment", async () => {
    const s = await setup();
    const sent = new Date(Date.now() - 2 * day);
    const lc = await createLandedCost({ invoiceId: s.invoiceId, date: sent.toISOString(), lines: freight(s, "100") });
    const row = await prisma.landedCost.findUniqueOrThrow({ where: { id: lc.id } });
    expect(row.date.getTime()).toBe(sent.getTime());
    expect(await adjustments(s.invoiceId)).toHaveLength(0);
    expect((await getLandedCosts(s.invoiceId))?.received).toBe(false);
  });

  it("edit after receipt writes only the difference and keeps the document date", async () => {
    const s = await setup();
    const sent = new Date(Date.now() - 2 * day);
    const lc = await createLandedCost({ invoiceId: s.invoiceId, date: sent.toISOString(), lines: freight(s, "100") });
    await receive(s, "10");
    expect(str(await costMain(s))).toBe("20.00");
    await sell(s, "6");

    await updateLandedCost(lc.id, {
      invoiceId: s.invoiceId,
      date: new Date(Date.now() - 5 * day).toISOString(),
      lines: freight(s, "150"),
    });

    const row = await prisma.landedCost.findUniqueOrThrow({ where: { id: lc.id } });
    expect(row.date.getTime()).toBe(sent.getTime());
    const [adj] = await adjustments(s.invoiceId);
    expect(adj.kind).toBe("EDIT");
    expect(str(adj.deltaMain)).toBe("50.00");
    expect(str(adj.lines[0].stockMain)).toBe("20.00");
    expect(str(adj.lines[0].cogsMain)).toBe("30.00");
    expect(str(await costMain(s))).toBe("25.00");

    // An edit that changes nothing in USD writes nothing.
    await updateLandedCost(lc.id, { invoiceId: s.invoiceId, lines: freight(s, "150") });
    expect(await adjustments(s.invoiceId)).toHaveLength(1);
  });

  it("delete after receipt writes a negative adjustment and keeps the row", async () => {
    const s = await setup();
    const lc = await createLandedCost({ invoiceId: s.invoiceId, lines: freight(s, "100") });
    await receive(s, "10");
    await sell(s, "6");

    await deleteLandedCost(lc.id);

    expect(await prisma.landedCost.findUnique({ where: { id: lc.id } })).toBeNull();
    const [adj] = await adjustments(s.invoiceId);
    expect(adj.kind).toBe("DELETE");
    expect(adj.landedCostId).toBeNull();
    expect(adj.invoiceId).toBe(s.invoiceId);
    expect(str(adj.deltaMain)).toBe("-100.00");
    expect(str(adj.lines[0].stockMain)).toBe("-40.00");
    expect(str(adj.lines[0].cogsMain)).toBe("-60.00");
    expect(str(await costMain(s))).toBe("10.00");
  });

  it("paid cost cannot be edited or deleted after receipt", async () => {
    const s = await setup();
    const lc = await createLandedCost({ invoiceId: s.invoiceId, lines: freight(s, "100") });
    const usd = await createAccount({ name: "دولار", type: "CASH", currency: "USD", isDefault: false, openingBalance: "1000" });
    const line = await prisma.landedCostLine.findFirstOrThrow({ where: { landedCostId: lc.id } });
    await payLandedCost({
      landedCostId: lc.id,
      settlements: [{ landedCostLineId: line.id, amount: "50", method: "CASH", accountId: usd.id }],
    });
    await receive(s, "10");

    await expect(updateLandedCost(lc.id, { invoiceId: s.invoiceId, lines: freight(s, "150") })).rejects.toThrow(
      "LANDED_COST_PAID",
    );
    await expect(deleteLandedCost(lc.id)).rejects.toThrow("LANDED_COST_PAID");
    expect(await adjustments(s.invoiceId)).toHaveLength(0);
  });

  it("no usd figure after receipt is refused", async () => {
    const s = await setup();
    const lc = await createLandedCost({ invoiceId: s.invoiceId, lines: freight(s, "100") });
    await receive(s, "10");

    // An old line with no USD figure: the edit's difference can't be known.
    await prisma.landedCostLine.updateMany({ where: { landedCostId: lc.id }, data: { amountMain: null } });
    await expect(updateLandedCost(lc.id, { invoiceId: s.invoiceId, lines: freight(s, "150") })).rejects.toThrow(
      "LANDED_COST_NO_USD",
    );
    await expect(deleteLandedCost(lc.id)).rejects.toThrow("LANDED_COST_NO_USD");

    // An invoice with no USD subtotal: nothing to split against.
    await prisma.invoice.update({ where: { id: s.invoiceId }, data: { subtotalMain: null } });
    await expect(createLandedCost({ invoiceId: s.invoiceId, lines: freight(s, "100") })).rejects.toThrow(
      "LANDED_COST_NO_USD",
    );
    expect(await prisma.landedCost.count({ where: { invoiceId: s.invoiceId } })).toBe(1);
    expect(await adjustments(s.invoiceId)).toHaveLength(0);
  });

  it("partly received order splits only the received share", async () => {
    const s = await setup();
    await receive(s, "4");

    await createLandedCost({ invoiceId: s.invoiceId, lines: freight(s, "100") });

    const [adj] = await adjustments(s.invoiceId);
    // 4 of 10 received: $40 of the $100 leaves transit, the rest waits for the
    // later receipts, which pick it up through the multiplier.
    expect(str(adj.transitMain)).toBe("40.00");
    expect(str(adj.remainderMain)).toBe("0.00");
    expect(adj.lines[0].receivedQty.toString()).toBe("4");
    expect(str(adj.lines[0].shareMain)).toBe("40.00");
    expect(str(adj.lines[0].stockMain)).toBe("40.00");
    expect(str(adj.lines[0].cogsMain)).toBe("0.00");
    expect(str(await costMain(s))).toBe("20.00");
  });
});
