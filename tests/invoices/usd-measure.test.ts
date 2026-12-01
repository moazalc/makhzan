import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeThirdParty } from "../helpers/fixtures";
import { makeValidatedInvoice, reload, setupSale } from "../helpers/invoice-flow";
import { createAccount } from "@/modules/banking/service";
import { applyMovement } from "@/modules/warehouses/service";
import { correctExchangeRate } from "@/modules/money/service";
import { runChecks } from "@/lib/reconcile/run";
import { USD_CHECKS } from "@/lib/reconcile/checks";
import {
  confirmOrder,
  createCreditNote,
  createInvoiceFromPO,
  createPurchaseOrder,
  getInvoiceCreditables,
  giveDiscount,
  payVendor,
  refundCreditNote,
  registerPayment,
  sellAtCounter,
  undoDiscount,
  validateCreditNote,
  validateVendorInvoice,
} from "@/modules/invoices/service";

// ---------------------------------------------------------------------------
// Invoices, payments, discounts and refunds freeze a USD value beside each
// base figure (lib/measure.ts). The point of it shows in a credit sale paid
// after the dinar moved: the base books say nothing happened, the dollar books
// say the business lost money.
// ---------------------------------------------------------------------------

const usdRate = (rate: string, effectiveFrom = new Date(Date.now() - 3_600_000)) =>
  prisma.exchangeRate.create({ data: { currency: "USD", effectiveFrom, rateToBase: dec(rate) } });

const str = (value: Prisma.Decimal | null) => (value === null ? null : value.toFixed(2));
const allocationOf = (invoiceId: string) =>
  prisma.paymentAllocation.findFirstOrThrow({ where: { invoiceId } });

const lydAccount = (openingBalance?: string) =>
  createAccount({ name: "دينار", type: "CASH", currency: "LYD", isDefault: false, openingBalance });

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await usdRate("10");
});

describe("documents", () => {
  it("an LYD invoice measures its totals", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000, taxRate: 10 }]);
    expect(str(invoice.subtotalUsd)).toBe("100.00");
    expect(str(invoice.taxTotalUsd)).toBe("10.00");
    expect(str(invoice.totalUsd)).toBe("110.00");
    expect(str(invoice.paidAmountUsd)).toBe("0.00");
  });

  it("a USD invoice measures to its own totals", async () => {
    const setup = await setupSale({ currency: "USD" });
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 100 }], "USD");
    expect(str(invoice.totalUsd)).toBe("100.00");
  });
});

describe("payments", () => {
  it("an LYD credit sale paid after the dinar fell shows the USD loss", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000 }]);
    expect(str(invoice.totalUsd)).toBe("100.00");
    await usdRate("12.5", new Date());

    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "1000" }],
    });
    const alloc = await allocationOf(invoice.id);
    expect(alloc.usdRate?.toString()).toBe("12.5");
    expect(str(alloc.amountUsd)).toBe("80.00");
    expect(str(alloc.fxGainLossUsd)).toBe("-20.00");
    expect(str(alloc.fxGainLossBase)).toBe("0.00");
    expect(str((await reload(invoice.id)).paidAmountUsd)).toBe("80.00");
  });

  it("a USD invoice paid in dinars by transfer books the bank rate gap, not FX", async () => {
    const setup = await setupSale({ currency: "USD" });
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 100 }], "USD");
    const lyd = await lydAccount();
    await prisma.exchangeRate.create({
      data: { currency: "USD", type: "BANK", effectiveFrom: new Date(), rateToBase: dec(12) },
    });

    await registerPayment({
      customerId: setup.customerId,
      accountId: lyd.id,
      rateType: "BANK",
      allocations: [{ invoiceId: invoice.id, amount: "100" }],
    });
    const alloc = await allocationOf(invoice.id);
    expect(str(alloc.amountBase)).toBe("1200.00");
    // Measured at the cash rate, never the bank one.
    expect(alloc.usdRate?.toString()).toBe("10");
    expect(str(alloc.amountUsd)).toBe("120.00");
    // The $20 above the debt came from the bank rate, not the dollar moving.
    expect(str(alloc.bankRateDiffUsd)).toBe("20.00");
    expect(str(alloc.fxGainLossUsd)).toBe("0.00");
    expect(str(alloc.fxGainLossBase)).toBe("0.00");
    const cash = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: alloc.cashTxnId! } });
    expect(alloc.usdRate?.equals(cash.usdRate!)).toBe(true);
  });

  it("a vendor payment signs the USD difference like the base one", async () => {
    const vendor = await makeThirdParty();
    const setup = await setupSale({ currency: "USD" });
    const po = await createPurchaseOrder({
      customerId: vendor.id,
      currency: "USD",
      discountPct: "0",
      lines: [
        { productId: setup.productId, description: "Part", quantity: "1", unitPrice: "100", discountPct: "0", taxRate: "0" },
      ],
    });
    await confirmOrder(po.id);
    const bill = await createInvoiceFromPO(po.id);
    await validateVendorInvoice(bill.id, "V-1");
    const lyd = await lydAccount("5000");

    await payVendor({
      customerId: vendor.id,
      accountId: lyd.id,
      rate: "12",
      allocations: [{ invoiceId: bill.id, amount: "100" }],
    });
    const alloc = await allocationOf(bill.id);
    expect(str(alloc.fxGainLossBase)).toBe("-200.00");
    expect(str(alloc.fxGainLossUsd)).toBe("-20.00");
  });
});

describe("discounts and refunds", () => {
  it("a late discount and its undo move lateDiscountUsd", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000 }]);

    const discount = await giveDiscount({ invoiceId: invoice.id, amount: "50" });
    const row = await prisma.invoiceDiscount.findUniqueOrThrow({ where: { id: discount.id } });
    expect(row.usdRate?.toString()).toBe("10");
    expect(str(row.amountUsd)).toBe("5.00");
    expect(str((await reload(invoice.id)).lateDiscountUsd)).toBe("5.00");

    await undoDiscount(discount.id);
    expect(str((await reload(invoice.id)).lateDiscountUsd)).toBe("0.00");
  });

  it("a credit note and its refund measure at the note's rate", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000 }]);
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "1000" }],
    });
    const [line] = await getInvoiceCreditables(invoice.id);
    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line!.lineId, quantity: "1" }],
    });
    await validateCreditNote(note.id, { returnToStock: false });
    await usdRate("12.5", new Date());

    await refundCreditNote({ creditNoteId: note.id, accountId: setup.accountId, amount: "400" });
    const saved = await reload(note.id);
    expect(str(saved.totalUsd)).toBe("100.00");
    expect(str(saved.refundedAmountUsd)).toBe("40.00");
  });

  it("a counter sale measures everything it writes", async () => {
    const setup = await setupSale();
    await applyMovement(prisma, {
      productId: setup.productId,
      warehouseId: setup.warehouseId,
      type: "ADJUSTMENT",
      qtyDelta: dec(10),
      unitCost: dec(10),
      sourceType: "ADJUSTMENT",
      sourceId: null,
      userId: null,
    });

    const invoice = await sellAtCounter({
      warehouseId: setup.warehouseId,
      accountId: setup.accountId,
      currency: "LYD",
      rateType: "CASH",
      discountPct: "0",
      lines: [
        { productId: setup.productId, description: "Part", quantity: "1", unitPrice: "500", discountPct: "0", taxRate: "0" },
      ],
    });
    const saved = await reload(invoice.id);
    expect(str(saved.totalUsd)).toBe("50.00");
    expect(str(saved.paidAmountUsd)).toBe("50.00");
    const alloc = await allocationOf(invoice.id);
    expect(str(alloc.amountUsd)).toBe("50.00");
    const cash = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: alloc.cashTxnId! } });
    expect(str(cash.amountDeltaUsd)).toBe("50.00");
  });
});

describe("rate corrections", () => {
  it("re-measure an invoice, its discounts and its payments' USD gain or loss", async () => {
    await prisma.exchangeRate.deleteMany();
    const wrong = await usdRate("10");
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000 }]);
    const discount = await giveDiscount({ invoiceId: invoice.id, amount: "50" });
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "500" }],
    });

    await correctExchangeRate({ id: wrong.id, rateToBase: "8", note: "Typo" });

    const saved = await reload(invoice.id);
    expect(saved.usdRate?.toString()).toBe("8");
    expect(str(saved.totalUsd)).toBe("125.00");
    expect(str(saved.lateDiscountUsd)).toBe("6.25");
    const row = await prisma.invoiceDiscount.findUniqueOrThrow({ where: { id: discount.id } });
    expect(str(row.amountUsd)).toBe("6.25");
    // The cash froze its own rate and keeps it; the booked side moved.
    const alloc = await allocationOf(invoice.id);
    expect(str(alloc.amountUsd)).toBe("50.00");
    expect(str(alloc.fxGainLossUsd)).toBe("-12.50");
    expect((await runChecks(prisma, USD_CHECKS)).filter((r) => !r.ok)).toEqual([]);
  });

  it("re-measure the dependents of an invoice written before measurement", async () => {
    await prisma.exchangeRate.deleteMany();
    const wrong = await usdRate("10");
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000 }]);
    // As production looks between the deploy and the backfill.
    await prisma.$executeRaw`UPDATE "Invoice" SET "subtotalUsd" = NULL, "taxTotalUsd" = NULL, "totalUsd" = NULL WHERE id = ${invoice.id}`;
    const discount = await giveDiscount({ invoiceId: invoice.id, amount: "50" });
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "500" }],
    });

    await correctExchangeRate({ id: wrong.id, rateToBase: "8", note: "Typo" });

    const row = await prisma.invoiceDiscount.findUniqueOrThrow({ where: { id: discount.id } });
    expect(row.usdRate?.toString()).toBe("8");
    expect(str((await allocationOf(invoice.id)).fxGainLossUsd)).toBe("-12.50");
    // The invoice's own figures are still the backfill's to fill.
    expect((await reload(invoice.id)).totalUsd).toBeNull();
    const measure = (await runChecks(prisma, USD_CHECKS)).find((r) => r.key === "usd-measure")!;
    expect(measure.failures).toEqual([]);
  });
});

describe("vendor payments", () => {
  it("read the invoice only once its row is free, so a concurrent writer is not overwritten", async () => {
    const vendor = await makeThirdParty();
    const setup = await setupSale();
    const po = await createPurchaseOrder({
      customerId: vendor.id,
      currency: "LYD",
      discountPct: "0",
      lines: [
        { productId: setup.productId, description: "Part", quantity: "1", unitPrice: "1000", discountPct: "0", taxRate: "0" },
      ],
    });
    await confirmOrder(po.id);
    const bill = await createInvoiceFromPO(po.id);
    await validateVendorInvoice(bill.id, "V-1");
    const lyd = await lydAccount("5000");

    // Another writer (the backfill) holds the invoice row and sets its paid
    // figure; the payment starts meanwhile and must build on what it commits.
    let paying: Promise<unknown> | undefined;
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE "Invoice" SET "paidAmountUsd" = 7 WHERE id = ${bill.id}`;
      paying = payVendor({
        customerId: vendor.id,
        accountId: lyd.id,
        allocations: [{ invoiceId: bill.id, amount: "100" }],
      });
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    await paying;

    expect(str((await reload(bill.id)).paidAmountUsd)).toBe("17.00");
  });
});
