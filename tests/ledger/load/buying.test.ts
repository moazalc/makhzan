import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../../helpers/db";
import { asSuperAdmin } from "../../helpers/auth";
import { expectBalanced, summary } from "../../helpers/ledger";
import { fullFlow, usdFlow } from "../../helpers/reconcile-flow";
import { setupSale, makeValidatedInvoice } from "../../helpers/invoice-flow";
import { lateLandedCost, lateOrder, rate10 } from "../../helpers/late-landed";
import { loaderFor } from "@/lib/ledger/load";
import { loadCtx } from "@/lib/ledger/load/fill";
import { keepCents } from "@/lib/ledger/rules/lines";
import { avgMainBefore, replayCostMain, type CostEvent } from "@/lib/cost-usd";
import type { LoadCtx, Loaded, SourceType } from "@/lib/ledger/source";
import {
  confirmOrder,
  createCreditNote,
  createInvoiceFromPO,
  createPurchaseOrder,
  getInvoiceCreditables,
  giveDiscount,
  receivePurchaseOrder,
  refundCreditNote,
  registerPayment,
  validateCreditNote,
  validateVendorInvoice,
} from "@/modules/invoices/service";
import { adjustStock, receiveStock } from "@/modules/warehouses/service";

// The seeded USD cash rate is 5: 50 LYD = 10.00 USD.

const D = (v: string | number) => new Prisma.Decimal(v);

async function load(type: SourceType, id: string, extra: Partial<LoadCtx> = {}): Promise<Loaded> {
  const loader = loaderFor(type);
  if (!loader) throw new Error(`no loader for ${type}`);
  const out = await prisma.$transaction((tx) => loader(tx, id, loadCtx(tx, extra)));
  expectBalanced({ ...out.entry, lines: keepCents(out.entry.lines) });
  return out;
}

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("selling loaders", () => {
  it("a sale is issued, delivered and paid", async () => {
    await fullFlow();
    const sale = await prisma.invoice.findFirstOrThrow({ where: { direction: "SALE" } });
    const issued = await load("INVOICE", sale.id);
    expect([issued.entry.sourceType, issued.entry.sourceId]).toEqual(["INVOICE", sale.id]);
    expect(summary(issued.entry)).toEqual(["debit receivables 64.00", "credit sales 64.00"]);
    const delivery = await prisma.delivery.findFirstOrThrow();
    expect(summary((await load("DELIVERY", delivery.id)).entry)).toEqual(["debit cogs 40.00", "credit stock 40.00"]);
    const pay = await prisma.paymentAllocation.findFirstOrThrow({ where: { invoiceId: sale.id } });
    const paid = await load("PAYMENT", pay.cashTxnId!);
    expect(summary(paid.entry)).toEqual(["debit cash 64.00", "credit receivables 64.00"]);
  });

  it("a discount", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 500 }]);
    await giveDiscount({ invoiceId: invoice.id, amount: "50" });
    const d = await prisma.invoiceDiscount.findFirstOrThrow();
    expect(summary((await load("INVOICE_DISCOUNT", d.id)).entry)).toEqual(["debit salesDiscounts 10.00", "credit receivables 10.00"]);
  });

  it("a credit note on a paid invoice and its refund", async () => {
    const setup = await setupSale({ openingBalance: 10000 });
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000 }]);
    await registerPayment({ customerId: setup.customerId, accountId: setup.accountId, allocations: [{ invoiceId: invoice.id, amount: "1000" }] });
    const [line] = await getInvoiceCreditables(invoice.id);
    const note = await createCreditNote({ invoiceId: invoice.id, returnToStock: false, lines: [{ invoiceLineId: line!.lineId, quantity: "1" }] });
    await validateCreditNote(note.id, { returnToStock: false });
    expect(summary((await load("CREDIT_NOTE", note.id)).entry)).toEqual(["debit salesReturns 200.00", "credit customerCredit 200.00"]);
    await refundCreditNote({ creditNoteId: note.id, accountId: setup.accountId, amount: "400" });
    const r = await prisma.accountTransaction.findFirstOrThrow({ where: { sourceType: "CREDIT_NOTE_REFUND" } });
    const refund = await load("CREDIT_NOTE_REFUND", r.id);
    expect([refund.entry.sourceType, refund.entry.sourceId]).toEqual(["CREDIT_NOTE_REFUND", r.id]);
    expect(summary(refund.entry)).toEqual(["debit customerCredit 80.00", "credit cash 80.00"]);
  });

  it("an invoice from before the first rate is measured at it", async () => {
    await fullFlow();
    const sale = await prisma.invoice.findFirstOrThrow({ where: { direction: "SALE" } });
    await prisma.invoice.update({ where: { id: sale.id }, data: { rateToMain: null, subtotalMain: null, taxTotalMain: null, totalMain: null } });
    const { entry, fills } = await load("INVOICE", sale.id);
    expect(summary(entry)).toEqual(["debit receivables 64.00", "credit sales 64.00"]);
    expect(fills.length).toBeGreaterThan(0);
  });
});

describe("buying loaders", () => {
  it("a vendor invoice and the receipt that completes its order", async () => {
    await fullFlow();
    const bill = await prisma.invoice.findFirstOrThrow({ where: { direction: "PURCHASE" } });
    expect(summary((await load("INVOICE", bill.id)).entry)).toEqual(["debit goodsInTransit 100.00", "credit payables 100.00"]);
    const receipt = await prisma.receipt.findFirstOrThrow();
    const { entry } = await load("RECEIPT", receipt.id);
    expect([entry.sourceType, entry.sourceId]).toEqual(["RECEIPT", receipt.id]);
    expect(summary(entry)).toEqual(["debit stock 100.00", "credit goodsInTransit 100.00"]);
  });

  it("the last receipt carries what is left in transit", async () => {
    const setup = await setupSale({ openingBalance: 10000 });
    const po = await createPurchaseOrder({
      customerId: setup.customerId, currency: "LYD", discountPct: "0",
      lines: [{ productId: setup.productId, description: "Part", quantity: "3", unitPrice: "35", discountPct: "0", taxRate: "0" }],
    });
    await confirmOrder(po.id);
    const bill = await createInvoiceFromPO(po.id);
    await validateVendorInvoice(bill.id, "V-1");
    // 105 LYD = 21.00 USD; three receipts of one unit at 7.00 each.
    for (let i = 0; i < 3; i++) {
      await receivePurchaseOrder({ orderId: po.id, lines: [{ productId: setup.productId, warehouseId: setup.warehouseId, quantity: "1" }] });
    }
    const receipts = await prisma.receipt.findMany({ orderBy: [{ receivedAt: "asc" }, { createdAt: "asc" }] });
    expect(summary((await load("RECEIPT", receipts[0].id)).entry)).toEqual(["debit stock 7.00", "credit goodsInTransit 7.00"]);
    // Nudge the stored cost so the last receipt has a cent to send to rounding.
    await prisma.receiptLine.updateMany({ where: { receiptId: receipts[2].id }, data: { unitCostMain: D("6.99") } });
    expect(summary((await load("RECEIPT", receipts[2].id)).entry)).toEqual([
      "debit stock 6.99", "debit rounding 0.01", "credit goodsInTransit 7.00",
    ]);
  });

  it("a landed cost and its payment", async () => {
    await usdFlow();
    const lc = await prisma.landedCost.findFirstOrThrow();
    const entered = await load("LANDED_COST", lc.id);
    expect(entered.entry.sourceType).toBe("LANDED_COST");
    const lines = await prisma.landedCostLine.findMany({ where: { landedCostId: lc.id } });
    const total = lines.reduce((s, l) => s.plus(l.amountMain!), D(0));
    const dr = entered.entry.lines.find((l) => l.side === "debit")!;
    expect(dr.usd.toFixed(2)).toBe(total.toFixed(2));
    const pay = await prisma.landedCostPayment.findFirstOrThrow();
    const paid = await load("LANDED_COST_PAYMENT", pay.id);
    expect([paid.entry.sourceType, paid.entry.sourceId]).toEqual(["LANDED_COST_PAYMENT", pay.id]);
  });
});

describe("landed cost adjustment loader", () => {
  it("returns the rule's entry from the stored split", async () => {
    await rate10();
    const { productId } = await lateLandedCost();
    const adj = await prisma.landedCostAdjustment.findFirstOrThrow({ include: { lines: true } });
    expect(adj.lines).toHaveLength(1);
    const { entry } = await load("LANDED_COST_ADJUSTMENT", adj.id);
    expect([entry.sourceType, entry.sourceId]).toEqual(["LANDED_COST_ADJUSTMENT", adj.id]);
    expect(entry.date.getTime()).toBe(adj.date.getTime());
    expect(summary(entry)).toEqual(["debit stock 100.00", "credit goodsInTransit 100.00"]);
    expect(entry.lines.find((l) => l.side === "debit")!.productId).toBe(productId);
  });

  it("a stored split with a remainder reads as fully received", async () => {
    await rate10();
    await lateLandedCost();
    const adj = await prisma.landedCostAdjustment.findFirstOrThrow({ include: { lines: true } });
    // Nudge the stored figures: 99.50 to the product, 0.50 of rounding.
    await prisma.landedCostAdjustmentLine.updateMany({ where: { adjustmentId: adj.id }, data: { stockMain: D("99.50"), cogsMain: D(0) } });
    await prisma.landedCostAdjustment.update({ where: { id: adj.id }, data: { remainderMain: D("0.50") } });
    expect(summary((await load("LANDED_COST_ADJUSTMENT", adj.id)).entry)).toEqual([
      "debit stock 99.50", "debit rounding 0.50", "credit goodsInTransit 100.00",
    ]);
  });
});

describe("receipts after a late landed cost", () => {
  it("completing receipt after a late cost leaves transit at zero", async () => {
    await rate10();
    const s = await lateOrder();
    await s.receive("4");
    await s.landed("100");
    const second = await s.receive("6");
    // 6 units at $20 ($10 + the doubled freight share); the $40 the adjustment
    // already moved is not counted again.
    expect(summary((await load("RECEIPT", second.id)).entry)).toEqual(["debit stock 120.00", "credit goodsInTransit 120.00"]);
  });

  it("a cost changed after the completing receipt does not change it on reload", async () => {
    await rate10();
    const s = await lateOrder();
    const lc = await s.landed("100");
    await s.receive("4");
    await s.edit(lc.id, "150");
    const second = await s.receive("6");
    await s.edit(lc.id, "50");
    await s.remove(lc.id);
    // Before it: $100 + $150 landed − $80 (4 × $20) − $20 (the edit's 4/10 of $50).
    expect(summary((await load("RECEIPT", second.id)).entry)).toEqual(["debit stock 150.00", "credit goodsInTransit 150.00"]);
  });
});

describe("stock loaders", () => {
  it("a manual stock-in and a write-off", async () => {
    const setup = await setupSale();
    await prisma.product.update({ where: { id: setup.productId }, data: { costPriceMain: D(10) } });
    await receiveStock({ productId: setup.productId, warehouseId: setup.warehouseId, quantity: "4", unitCost: "10", initial: false });
    const inMove = await prisma.stockMovement.findFirstOrThrow({ where: { type: "PURCHASE_IN" } });
    expect(summary((await load("STOCK_MOVEMENT", inMove.id)).entry)).toEqual(["debit stock 40.00", "credit stockDifferences 40.00"]);
    await adjustStock({ productId: setup.productId, warehouseId: setup.warehouseId, direction: "DECREASE", quantity: "1", reasonCode: "DAMAGE", reason: "broken" });
    const out = await prisma.stockMovement.findFirstOrThrow({ where: { type: "ADJUSTMENT" } });
    expect(summary((await load("STOCK_MOVEMENT", out.id)).entry)).toEqual(["debit stockDifferences 10.00", "credit stock 10.00"]);
  });

  it("a cost-less imported movement takes the product cost and is reported", async () => {
    const setup = await setupSale();
    await prisma.product.update({ where: { id: setup.productId }, data: { costPriceMain: D("12.5") } });
    const m = await prisma.stockMovement.create({
      data: { productId: setup.productId, warehouseId: setup.warehouseId, type: "INITIAL", qtyDelta: D(2), qtyAfter: D(2) },
    });
    const { entry, fills } = await load("STOCK_MOVEMENT", m.id);
    expect(summary(entry)).toEqual(["debit stock 25.00", "credit openingBalances 25.00"]);
    expect(fills[0].what).toBe("unitCostMain 12.5 (product cost)");
    const replayed = await load("STOCK_MOVEMENT", m.id, { avgMainBefore: () => D("11") });
    expect(summary(replayed.entry)).toEqual(["debit stock 22.00", "credit openingBalances 22.00"]);
  });

  it("avgMainBefore gives each movement the average around it", () => {
    const at = (s: string) => new Date(`2026-01-0${s}T00:00:00Z`);
    const mv = (id: string, day: string, qty: number, sourceType: string | null = null): CostEvent => ({
      kind: "movement", at: at(day), sourceType, sourceId: null, qty: D(qty), movementIds: [id], deliveryLineIds: [],
    });
    const events: CostEvent[] = [
      mv("import", "1", 10),
      { kind: "hand", at: at("2"), id: "h", costMain: D(12) },
      mv("sale", "3", -2, "DELIVERY"),
      { kind: "receipt", at: at("4"), receiptId: "r", qty: D(8), unitMain: D(15), movementIds: ["rm"] },
      mv("adjust", "5", -1, "MANUAL"),
    ];
    const avg = avgMainBefore(events);
    // No average yet at the import: it takes the first one the product reaches.
    expect(avg.get("import")?.toString()).toBe("12");
    expect(avg.get("sale")?.toString()).toBe("12");
    expect(avg.get("adjust")?.toFixed(2)).toBe("13.50");
  });

  it("a landed event raises the average after a receipt at the same instant, by the stored on-hand", () => {
    const at = new Date("2026-01-05T00:00:00Z");
    const later = new Date("2026-01-06T00:00:00Z");
    const events: CostEvent[] = [
      { kind: "landed", at, adjustmentLineId: "a", stockMain: D(40), productOnHand: D(4) },
      { kind: "receipt", at, receiptId: "r", qty: D(4), unitMain: D(10), movementIds: ["rm"] },
      { kind: "movement", at: later, sourceType: "DELIVERY", sourceId: "d", qty: D(-1), movementIds: ["sm"], deliveryLineIds: ["dl"] },
    ];
    const r = replayCostMain(events);
    expect(r.costPriceMain?.toFixed(2)).toBe("20.00");
    expect(r.deliveryLineMain.get("dl")?.toFixed(2)).toBe("20.00");
    expect(avgMainBefore(events).get("sm")?.toFixed(2)).toBe("20.00");
    // No average yet: nothing to raise.
    expect(replayCostMain([events[0]]).costPriceMain).toBeNull();
  });
});
