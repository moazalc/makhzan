import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  confirmOrder,
  countInvoiceViews,
  countPurchaseOrderViews,
  createInvoiceFromPO,
  createPurchaseOrder,
  listInvoices,
  listOrders,
  listReceipts,
  receivePurchaseOrder,
  receivingStateOf,
  validateVendorInvoice,
} from "@/modules/invoices/service";
import { purchaseSteps } from "@/modules/invoices/purchase-progress";

// ---------------------------------------------------------------------------
// The purchase lists and progress line (2026-09-22 redesign): the PO chips —
// "to bill", "to receive" — the received state on each PO row, the vendor
// invoice chips, and the order → bill → goods → paid line.
// ---------------------------------------------------------------------------

const DAY = 86_400_000;
const page = { page: 1, pageSize: 50, q: "", sort: null };

async function setup() {
  const [vendor, other, product, warehouse] = await Promise.all([
    makeThirdParty(),
    makeThirdParty(),
    makeProduct(),
    makeWarehouse(),
  ]);
  return { vendorId: vendor.id, otherId: other.id, productId: product.id, warehouseId: warehouse.id };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** A confirmed PO for 10 units, for `vendorId`. */
async function confirmedPO(s: Setup, vendorId = s.vendorId) {
  const order = await createPurchaseOrder({
    customerId: vendorId,
    currency: "LYD",
    discountPct: "0",
    lines: [
      { productId: s.productId, description: "Part", quantity: "10", unitPrice: "50", discountPct: "0", taxRate: "0" },
    ],
  });
  await confirmOrder(order.id);
  return order;
}

async function billed(s: Setup, ref: string, vendorId = s.vendorId) {
  const order = await confirmedPO(s, vendorId);
  const invoice = await createInvoiceFromPO(order.id);
  await validateVendorInvoice(invoice.id, ref);
  return { order, invoice };
}

function receive(s: Setup, orderId: string, quantity: string) {
  return receivePurchaseOrder({
    orderId,
    lines: [{ productId: s.productId, warehouseId: s.warehouseId, quantity }],
  });
}

describe("purchase order chips", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("'to bill' is confirmed with no bill; 'to receive' is anything still to come in", async () => {
    const s = await setup();
    const waitingForBill = await confirmedPO(s);
    const { order: nothingIn } = await billed(s, "V-1");
    const { order: partlyIn } = await billed(s, "V-2");
    await receive(s, partlyIn.id, "4");
    const { order: allIn } = await billed(s, "V-3");
    await receive(s, allIn.id, "10");
    await createPurchaseOrder({
      customerId: s.vendorId,
      currency: "LYD",
      discountPct: "0",
      lines: [{ productId: s.productId, description: "Part", quantity: "1", unitPrice: "5", discountPct: "0", taxRate: "0" }],
    });

    const toBill = await listOrders({ ...page, direction: "PURCHASE", purchaseView: "toBill" });
    expect(toBill.rows.map((r) => r.id)).toEqual([waitingForBill.id]);

    const toReceive = await listOrders({ ...page, direction: "PURCHASE", purchaseView: "toReceive" });
    expect(new Set(toReceive.rows.map((r) => r.id))).toEqual(
      new Set([waitingForBill.id, nothingIn.id, partlyIn.id]),
    );

    expect(await countPurchaseOrderViews({})).toEqual({ drafts: 1, toBill: 1, toReceive: 3, cancelled: 0 });
  });

  it("says on each row how much has come in", async () => {
    const s = await setup();
    const { order: nothingIn } = await billed(s, "V-1");
    const { order: partlyIn } = await billed(s, "V-2");
    await receive(s, partlyIn.id, "4");
    const { order: allIn } = await billed(s, "V-3");
    await receive(s, allIn.id, "10");

    const { rows } = await listOrders({ ...page, direction: "PURCHASE" });
    const state = new Map(rows.map((r) => [r.id, r.receiving]));
    expect(state.get(nothingIn.id)).toBe("none");
    expect(state.get(partlyIn.id)).toBe("partial");
    expect(state.get(allIn.id)).toBe("full");
  });

  it("counts and filters one vendor's orders only", async () => {
    const s = await setup();
    await confirmedPO(s);
    const theirs = await confirmedPO(s, s.otherId);
    const counts = await countPurchaseOrderViews({ customerId: s.otherId });
    expect(counts.toReceive).toBe(1);
    const { rows } = await listOrders({
      ...page,
      direction: "PURCHASE",
      customerId: s.otherId,
      purchaseView: "toReceive",
    });
    expect(rows.map((r) => r.id)).toEqual([theirs.id]);
  });
});

describe("vendor invoice chips", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("'overdue' is a bill we have not paid past its due date and the grace period", async () => {
    await prisma.appSettings.upsert({
      where: { id: "app" },
      update: { overdueInvoiceAlertDays: 3 },
      create: { id: "app", overdueInvoiceAlertDays: 3 },
    });
    const s = await setup();
    const { invoice: late } = await billed(s, "V-1");
    const { invoice: notDue } = await billed(s, "V-2");
    await prisma.invoice.update({ where: { id: late.id }, data: { dueDate: new Date(Date.now() - 10 * DAY) } });
    void notDue;

    const { rows } = await listInvoices({ ...page, direction: "PURCHASE", type: "INVOICE", view: "late" });
    expect(rows.map((r) => r.id)).toEqual([late.id]);
    expect(await countInvoiceViews({ direction: "PURCHASE", type: "INVOICE" })).toEqual({
      drafts: 0,
      unpaid: 2,
      late: 1,
      paid: 0,
    });
    // The sales chips are not counting purchase bills.
    expect((await countInvoiceViews({ type: "INVOICE" })).unpaid).toBe(0);
  });

  it("stamps a due date on a vendor bill when it is validated", async () => {
    const s = await setup();
    const { invoice } = await billed(s, "V-1");
    const row = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(row.dueDate).not.toBeNull();
  });
});

describe("goods receipts by vendor", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("lists only the receipts against that vendor's orders", async () => {
    const s = await setup();
    const { order: mine } = await billed(s, "V-1");
    await receive(s, mine.id, "10");
    const { order: theirs } = await billed(s, "V-2", s.otherId);
    await receive(s, theirs.id, "10");

    const { rows } = await listReceipts({ ...page, customerId: s.otherId });
    expect(rows.map((r) => r.order.id)).toEqual([theirs.id]);
  });
});

describe("receivingStateOf", () => {
  it("none, partial, full", () => {
    expect(receivingStateOf([{ received: "0", remaining: "10" }])).toBe("none");
    expect(receivingStateOf([{ received: "4", remaining: "6" }])).toBe("partial");
    expect(
      receivingStateOf([
        { received: "10", remaining: "0" },
        { received: "0", remaining: "2" },
      ]),
    ).toBe("partial");
    expect(receivingStateOf([{ received: "10", remaining: "0" }])).toBe("full");
  });
});

describe("purchaseSteps", () => {
  const date = new Date("2026-09-12T10:00:00.000Z");
  const bill = {
    id: "i1",
    label: "V-88213",
    status: "VALIDATED",
    date,
    validatedAt: date,
    total: "500",
    paid: "0",
    currency: "LYD",
    settled: false,
  };
  async function steps(over: Partial<Parameters<typeof purchaseSteps>[0]>) {
    const t = (await getDictionary("en")).purchases.progress;
    return purchaseSteps({
      order: { id: "o1", ref: "PO-0012", status: "CONFIRMED" },
      invoice: null,
      receiving: { state: "none", lastAt: null, receiptId: null },
      locale: "en",
      calendar: "gregorian",
      t,
      ...over,
    });
  }

  it("a confirmed PO with no bill is waiting on the vendor's paperwork", async () => {
    const s = await steps({});
    expect(s.map((x) => [x.key, x.state])).toEqual([
      ["order", "done"],
      ["invoice", "todo"],
      ["receipt", "todo"],
      ["payment", "todo"],
    ]);
  });

  it("a billed, part-received, part-paid purchase says exactly that", async () => {
    const s = await steps({
      invoice: { ...bill, paid: "200", status: "PARTIALLY_PAID" },
      receiving: { state: "partial", lastAt: date, receiptId: "r1" },
    });
    expect(s.find((x) => x.key === "invoice")?.detail).toContain("V-88213");
    const r = s.find((x) => x.key === "receipt")!;
    expect(r.state).toBe("partial");
    expect(r.href).toBe("/invoices/purchases/receipts/r1");
    expect(s.find((x) => x.key === "payment")?.state).toBe("partial");
  });

  it("leaves out the goods step when there is nothing to receive", async () => {
    const s = await steps({ order: null, receiving: null, invoice: { ...bill, settled: true, status: "PAID", paid: "500" } });
    expect(s.map((x) => [x.key, x.state])).toEqual([
      ["invoice", "done"],
      ["payment", "done"],
    ]);
  });
});
