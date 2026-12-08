import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../../helpers/db";
import { asSuperAdmin } from "../../helpers/auth";
import { setJournalMode } from "../../helpers/ledger";
import { usdFlow } from "../../helpers/reconcile-flow";
import { setupSale } from "../../helpers/invoice-flow";
import { lateLandedCost, rate10 } from "../../helpers/late-landed";
import { activeFor, netUsd, openFailures } from "./helpers";
import { activeEntryFor } from "@/lib/ledger/reverse";
import {
  createLandedCost,
  deleteLandedCost,
  refundAtCounter,
  sellAtCounter,
  undoDiscount,
  updateLandedCost,
} from "@/modules/invoices/service";
import { adjustStock, receiveStock } from "@/modules/warehouses/service";
import { commitImport } from "@/lib/import/commit";
import { planImport } from "@/lib/import/plan";
import { productImportResource } from "@/modules/products/import";
import { makeWarehouse } from "../../helpers/fixtures";

const D = (v: string | number) => new Prisma.Decimal(v);

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("live posting: invoices and stock", () => {
  it("with the mode OFF nothing posts", async () => {
    await usdFlow();
    expect(await prisma.journalEntry.count()).toBe(0);
    expect(await prisma.journalFailure.count()).toBe(0);
  });

  it("every sale, purchase and return posts one entry", async () => {
    await setJournalMode("SHADOW");
    await usdFlow();
    expect(await openFailures()).toEqual([]);
    for (const inv of await prisma.invoice.findMany({ where: { status: { not: "DRAFT" } } })) {
      await activeFor(inv.type === "CREDIT_NOTE" ? "CREDIT_NOTE" : "INVOICE", inv.id);
    }
    for (const d of await prisma.delivery.findMany()) await activeFor("DELIVERY", d.id);
    for (const r of await prisma.receipt.findMany()) await activeFor("RECEIPT", r.id);
    for (const a of await prisma.paymentAllocation.findMany()) await activeFor("PAYMENT", a.cashTxnId);
    for (const d of await prisma.invoiceDiscount.findMany()) await activeFor("INVOICE_DISCOUNT", d.id);
    for (const t of await prisma.accountTransaction.findMany({ where: { sourceType: "CREDIT_NOTE_REFUND" } })) {
      await activeFor("CREDIT_NOTE_REFUND", t.id);
    }
    for (const l of await prisma.landedCost.findMany()) await activeFor("LANDED_COST", l.id);
    for (const p of await prisma.landedCostPayment.findMany()) await activeFor("LANDED_COST_PAYMENT", p.id);
  });

  it("a late landed cost posts its adjustment against goods in transit", async () => {
    await setJournalMode("SHADOW");
    await rate10();
    await lateLandedCost();
    expect(await openFailures()).toEqual([]);
    const adj = await prisma.landedCostAdjustment.findFirstOrThrow();
    const id = await activeFor("LANDED_COST_ADJUSTMENT", adj.id);
    const lines = await prisma.journalLine.findMany({ where: { entryId: id }, include: { account: { select: { systemKey: true } } } });
    const net = (k: string) => lines.filter((l) => l.account.systemKey === k).reduce((s, l) => s.plus(l.debitUsd).minus(l.creditUsd), D(0)).toFixed(2);
    expect(net("stock")).toBe("100.00");
    expect(net("goodsInTransit")).toBe("-100.00");
  });

  it("a counter sale and its refund post and reconcile", async () => {
    await setJournalMode("SHADOW");
    const setup = await setupSale({ openingBalance: 1000 });
    await prisma.product.update({ where: { id: setup.productId }, data: { costPriceUsd: D(2) } });
    await receiveStock({ productId: setup.productId, warehouseId: setup.warehouseId, quantity: "5", unitCost: "10", initial: true });
    const sale = await sellAtCounter({
      warehouseId: setup.warehouseId, accountId: setup.accountId, currency: "LYD", rateType: "CASH", discountPct: "0",
      lines: [{ productId: setup.productId, description: "فلتر", quantity: "1", unitPrice: "80", discountPct: "0", taxRate: "0" }],
    });
    const line = await prisma.invoiceLine.findFirstOrThrow({ where: { invoiceId: sale.id } });
    await refundAtCounter({
      invoiceId: sale.id, accountId: setup.accountId, returnToStock: true,
      lines: [{ invoiceLineId: line.id, quantity: "1", warehouseId: setup.warehouseId }],
    });
    expect(await openFailures()).toEqual([]);
    expect(await netUsd("bankRateDifference")).toBe("0.00");
    expect(await netUsd("receivables")).toBe("0.00");
    expect(await netUsd("customerCredit")).toBe("0.00");
    // Sold at 16.00 and returned at 16.00.
    expect(await netUsd("sales")).toBe("-16.00");
    expect(await netUsd("salesReturns")).toBe("16.00");
  });

  it("undoing a discount reverses its entry", async () => {
    await setJournalMode("SHADOW");
    const { discountedId } = await usdFlow();
    const d = await prisma.invoiceDiscount.findFirstOrThrow({ where: { invoiceId: discountedId } });
    const before = await activeFor("INVOICE_DISCOUNT", d.id);
    await undoDiscount(d.id);
    expect(await activeEntryFor(prisma, "INVOICE_DISCOUNT", d.id)).toBeNull();
    expect(await prisma.journalEntry.count({ where: { reversesId: before } })).toBe(1);
    expect(await netUsd("salesDiscounts")).toBe("0.00");
  });

  it("editing a landed cost reposts it; deleting reverses it", async () => {
    await setJournalMode("SHADOW");
    await usdFlow();
    const bill = await prisma.invoice.findFirstOrThrow({ where: { direction: "PURCHASE", status: "VALIDATED", vendorRef: "V-2" } });
    const cat = await prisma.expenseCategory.findFirstOrThrow();
    const lc = await createLandedCost({
      invoiceId: bill.id,
      lines: [{ label: "Storage", categoryId: cat.id, amount: "500", currency: "LYD", exchangeRate: "1" }],
    });
    const first = await activeFor("LANDED_COST", lc.id);
    await updateLandedCost(lc.id, {
      invoiceId: bill.id,
      lines: [{ label: "Storage", categoryId: cat.id, amount: "1000", currency: "LYD", exchangeRate: "1" }],
    });
    const second = await activeFor("LANDED_COST", lc.id);
    expect(second).not.toBe(first);
    const lines = await prisma.journalLine.findMany({ where: { entryId: second, debitUsd: { gt: 0 } } });
    expect(lines.reduce((s, l) => s.plus(l.debitUsd), D(0)).toFixed(2)).toBe("200.00");
    await deleteLandedCost(lc.id);
    expect(await activeEntryFor(prisma, "LANDED_COST", lc.id)).toBeNull();
  });

  it("manual stock movements post", async () => {
    await setJournalMode("SHADOW");
    const setup = await setupSale();
    await prisma.product.update({ where: { id: setup.productId }, data: { costPriceUsd: D(10) } });
    const m = await receiveStock({ productId: setup.productId, warehouseId: setup.warehouseId, quantity: "4", unitCost: "50", initial: false });
    await activeFor("STOCK_MOVEMENT", m.id);
    const a = await adjustStock({ productId: setup.productId, warehouseId: setup.warehouseId, direction: "DECREASE", quantity: "1", reasonCode: "DAMAGE", reason: "x" });
    await activeFor("STOCK_MOVEMENT", a.id);
    expect(await openFailures()).toEqual([]);
  });

  it("an import posts each opening movement", async () => {
    await setJournalMode("SHADOW");
    const warehouse = await makeWarehouse();
    const plan = await planImport({
      resource: productImportResource,
      headers: ["label", "quantity"],
      rows: [["فلتر", "12"], ["زيت", "3"]],
      mapping: ["label", "quantity"],
    });
    await commitImport({ resource: productImportResource, plan, warehouseId: warehouse.id, fileName: "t.xlsx" });
    const moves = await prisma.stockMovement.findMany();
    expect(moves).toHaveLength(2);
    for (const m of moves) {
      const posted = await activeEntryFor(prisma, "STOCK_MOVEMENT", m.id);
      const failed = await prisma.journalFailure.count({ where: { sourceType: "STOCK_MOVEMENT", sourceId: m.id } });
      // Imported products have no USD cost yet, so the post is tried and fails as MISSING_COST.
      expect(posted ? 1 : failed).toBe(1);
    }
  });
});
