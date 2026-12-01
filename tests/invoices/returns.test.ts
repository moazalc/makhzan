import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { makeValidatedInvoice, reload, setupSale } from "../helpers/invoice-flow";
import { returnStatus } from "@/modules/invoices/credit-note-status";
import {
  createReturn,
  deliverInvoice,
  getInvoiceCreditables,
  getReturnContext,
  registerPayment,
  sellAtCounter,
} from "@/modules/invoices/service";
import { applyMovement } from "@/modules/warehouses/service";

// ---------------------------------------------------------------------------
// One-screen returns: confirming a return posts it — ledger, stock and any cash
// — in ONE transaction. Nothing is left half-done: a return that fails on its
// money leg must not leave a posted return (or a draft) behind.
// ---------------------------------------------------------------------------

const today = () => new Date().toISOString().slice(0, 10);
const daysFromToday = (n: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

async function firstLine(invoiceId: string) {
  return (await getInvoiceCreditables(invoiceId))[0]!;
}

async function returnCount() {
  return prisma.invoice.count({ where: { type: "CREDIT_NOTE" } });
}

async function stockOf(productId: string, warehouseId: string) {
  const level = await prisma.stockLevel.findUnique({
    where: { productId_warehouseId: { productId, warehouseId } },
    select: { quantity: true },
  });
  return level?.quantity ?? dec(0);
}

describe("createReturn", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("posts a return on an unpaid invoice straight away, goods back, nothing owed back", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 5, unitPrice: 20 }]);
    const line = await firstLine(invoice.id);

    const { note, cashTxnId } = await createReturn({
      invoiceId: invoice.id,
      returnToStock: true,
      lines: [{ invoiceLineId: line.lineId, quantity: "2", warehouseId: setup.warehouseId }],
    });

    const after = await reload(note.id);
    expect(after.status).toBe("VALIDATED");
    expect(after.total.equals(dec(40))).toBe(true);
    expect(returnStatus(after)).toBe("ABSORBED");
    expect(cashTxnId).toBeNull();
    expect((await stockOf(setup.productId, setup.warehouseId)).equals(dec(2))).toBe(true);
  });

  it("pays part of the leftover back in cash and keeps the rest as credit", async () => {
    const setup = await setupSale({ openingBalance: 1000 });
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 5, unitPrice: 20 }]);
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "100" }],
    });
    const line = await firstLine(invoice.id);

    const { note, cashTxnId } = await createReturn({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line.lineId, quantity: "2" }],
      refundAccountId: setup.accountId,
      refundAmount: "25",
      externalRef: "FT2629400123",
    });

    const after = await reload(note.id);
    expect(after.creditOpened.equals(dec(40))).toBe(true);
    expect(after.refundedAmount.equals(dec(25))).toBe(true);
    expect(returnStatus(after)).toBe("PARTLY_REFUNDED");
    const cash = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: cashTxnId! } });
    expect(cash.sourceType).toBe("CREDIT_NOTE_REFUND");
    expect(cash.externalRef).toBe("FT2629400123");
  });

  it("refuses more cash than the return leaves owed back, and leaves no return behind", async () => {
    const setup = await setupSale({ openingBalance: 1000 });
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 5, unitPrice: 20 }]);
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "30" }],
    });
    const line = await firstLine(invoice.id);

    // Return of 40 against 70 still owed: nothing is owed back at all.
    await expect(
      createReturn({
        invoiceId: invoice.id,
        returnToStock: false,
        lines: [{ invoiceLineId: line.lineId, quantity: "2" }],
        refundAccountId: setup.accountId,
        refundAmount: "10",
      }),
    ).rejects.toMatchObject({ code: "OVER_REFUND" });
    expect(await returnCount()).toBe(0);
  });

  it("refuses a walk-in return with no cash leg, and leaves no return behind", async () => {
    const setup = await setupSale();
    await applyMovement(prisma, {
      productId: setup.productId,
      warehouseId: setup.warehouseId,
      type: "ADJUSTMENT",
      qtyDelta: dec(5),
    });
    const sale = await sellAtCounter({
      warehouseId: setup.warehouseId,
      accountId: setup.accountId,
      currency: "LYD",
      rateType: "CASH",
      discountPct: "0",
      lines: [
        {
          productId: setup.productId,
          description: "فلتر",
          quantity: "1",
          unitPrice: "80",
          discountPct: "0",
          taxRate: "0",
        },
      ],
    });
    const line = await firstLine(sale.id);

    await expect(
      createReturn({
        invoiceId: sale.id,
        returnToStock: false,
        lines: [{ invoiceLineId: line.lineId, quantity: "1" }],
      }),
    ).rejects.toMatchObject({ code: "WALK_IN_REQUIRES_PAYMENT" });
    expect(await returnCount()).toBe(0);
  });

  it("refuses a return dated before the invoice", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 5, unitPrice: 20 }]);
    const line = await firstLine(invoice.id);

    await expect(
      createReturn({
        invoiceId: invoice.id,
        returnToStock: false,
        date: daysFromToday(-3),
        lines: [{ invoiceLineId: line.lineId, quantity: "1" }],
      }),
    ).rejects.toMatchObject({ code: "RETURN_BEFORE_INVOICE" });
  });

  it("refuses a return dated in the future", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 5, unitPrice: 20 }]);
    const line = await firstLine(invoice.id);

    await expect(
      createReturn({
        invoiceId: invoice.id,
        returnToStock: false,
        date: daysFromToday(2),
        lines: [{ invoiceLineId: line.lineId, quantity: "1" }],
      }),
    ).rejects.toMatchObject({ code: "RETURN_IN_FUTURE" });
  });

  it("dates the return and its ledger entry with the date given", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 5, unitPrice: 20 }]);
    const line = await firstLine(invoice.id);

    const { note } = await createReturn({
      invoiceId: invoice.id,
      returnToStock: false,
      date: today(),
      lines: [{ invoiceLineId: line.lineId, quantity: "1" }],
    });

    const after = await reload(note.id);
    expect(after.date.toISOString().slice(0, 10)).toBe(today());
    const entry = await prisma.creditEntry.findFirstOrThrow({
      where: { sourceType: "CREDIT_NOTE", sourceId: note.id },
    });
    expect(entry.valueDate.toISOString()).toBe(after.date.toISOString());
  });
});

describe("backdated returns", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  async function invoiceDated(setup: Awaited<ReturnType<typeof setupSale>>, daysAgo: number) {
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 5, unitPrice: 20 }]);
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { date: new Date(`${daysFromToday(-daysAgo)}T00:00:00Z`) },
    });
    return invoice;
  }

  it("stores the date given, not today", async () => {
    const setup = await setupSale();
    const invoice = await invoiceDated(setup, 10);
    const line = await firstLine(invoice.id);

    const { note } = await createReturn({
      invoiceId: invoice.id,
      returnToStock: false,
      date: daysFromToday(-5),
      lines: [{ invoiceLineId: line.lineId, quantity: "1" }],
    });

    expect((await reload(note.id)).date.toISOString().slice(0, 10)).toBe(daysFromToday(-5));
  });

  it("pays cash back on a backdated return when the payment came in before it", async () => {
    const setup = await setupSale({ openingBalance: 1000 });
    const invoice = await invoiceDated(setup, 10);
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      date: daysFromToday(-8),
      allocations: [{ invoiceId: invoice.id, amount: "100" }],
    });
    const line = await firstLine(invoice.id);

    const { note, cashTxnId } = await createReturn({
      invoiceId: invoice.id,
      returnToStock: false,
      date: daysFromToday(-5),
      lines: [{ invoiceLineId: line.lineId, quantity: "1" }],
      refundAccountId: setup.accountId,
      refundAmount: "20",
    });

    expect((await reload(note.id)).refundedAmount.equals(dec(20))).toBe(true);
    const cash = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: cashTxnId! } });
    expect(cash.valueDate.toISOString().slice(0, 10)).toBe(daysFromToday(-5));
  });
});

describe("getReturnContext", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("states what the party owes and where each line's goods left from", async () => {
    const setup = await setupSale();
    await applyMovement(prisma, {
      productId: setup.productId,
      warehouseId: setup.warehouseId,
      type: "ADJUSTMENT",
      qtyDelta: dec(10),
    });
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 5, unitPrice: 20 }]);
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "30" }],
    });
    await deliverInvoice({
      invoiceId: invoice.id,
      lines: [{ productId: setup.productId, warehouseId: setup.warehouseId, quantity: "5" }],
    });
    const line = await firstLine(invoice.id);

    const ctx = await getReturnContext(invoice.id);
    expect(ctx.owed).toBe("70");
    expect(ctx.heldCredit).toBe("0");
    expect(ctx.isWalkIn).toBe(false);
    expect(ctx.lineWarehouses).toEqual({ [line.lineId]: setup.warehouseId });
  });
});
