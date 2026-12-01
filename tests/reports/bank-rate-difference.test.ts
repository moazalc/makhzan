import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { applyMovement } from "@/modules/warehouses/service";
import { refundAtCounter, registerPayment, sellAtCounter } from "@/modules/invoices/service";
import { runBankRateDifference } from "@/modules/invoices/bank-rate-report";
import { resolvePeriod, type PeriodSettings } from "@/lib/reports/period";

// ---------------------------------------------------------------------------
// The bank rate difference card: the extra dollars a transfer brought in over
// the cash price, kept out of sales and margin and shown beside them instead.
// Counter sales carry it on the invoice (credit notes subtract it); transfer
// payments carry it on their allocation, dated by the cash movement.
// ---------------------------------------------------------------------------

const SETTINGS: PeriodSettings = { fiscalYearStartMonth: 1, timezone: "Africa/Tripoli", weekStartDay: 0 };
const on = (day: string) => new Date(`${day}T10:00:00.000Z`);
const may = resolvePeriod({ period: "custom", from: "2026-05-01", to: "2026-05-28" }, SETTINGS, on("2026-05-15"));

describe("bank rate difference", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
    await prisma.exchangeRate.create({
      data: { currency: "USD", type: "CASH", effectiveFrom: new Date(), rateToBase: dec("7") },
    });
    await prisma.exchangeRate.create({
      data: { currency: "USD", type: "BANK", effectiveFrom: new Date(Date.now() - 1000), rateToBase: dec("7.5") },
    });
  });

  async function transferSale(day: string | Date = "2026-05-10") {
    const s = await setupSale();
    await prisma.product.update({
      where: { id: s.productId },
      data: { currency: "USD", retailPrice: dec("100"), sellPrice: dec("90") },
    });
    await applyMovement(prisma, {
      productId: s.productId,
      warehouseId: s.warehouseId,
      type: "ADJUSTMENT",
      qtyDelta: dec(5),
      unitCost: dec(10),
      sourceType: "ADJUSTMENT",
      sourceId: null,
      userId: null,
    });
    const invoice = await sellAtCounter({
      warehouseId: s.warehouseId,
      accountId: s.accountId,
      currency: "LYD",
      rateType: "BANK",
      discountPct: "0",
      lines: [
        { productId: s.productId, description: "Part", quantity: "1", unitPrice: "750", discountPct: "0", taxRate: "0" },
      ],
    });
    await prisma.invoice.update({ where: { id: invoice.id }, data: { date: typeof day === "string" ? on(day) : day } });
    return { s, invoice };
  }

  /** A credit-sale payment whose allocation carries a hand-set bank rate difference. */
  async function transferPayment(day: string | Date, over: { direction?: "PURCHASE" } = {}) {
    const s = await setupSale();
    const { invoice } = await makeValidatedInvoice(s, [{ quantity: 1, unitPrice: 100 }]);
    await registerPayment({
      customerId: s.customerId,
      accountId: s.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "100" }],
    });
    const alloc = await prisma.paymentAllocation.findFirstOrThrow({ where: { invoiceId: invoice.id } });
    await prisma.paymentAllocation.update({ where: { id: alloc.id }, data: { bankRateDiffUsd: dec("3.50") } });
    await prisma.accountTransaction.update({ where: { id: alloc.cashTxnId }, data: { valueDate: typeof day === "string" ? on(day) : day } });
    if (over.direction) {
      await prisma.invoice.update({ where: { id: invoice.id }, data: { direction: over.direction } });
    }
  }

  it("sums counter sales and transfer payments in the period", async () => {
    await transferSale();
    await transferPayment("2026-05-12");

    expect(await runBankRateDifference(may)).toEqual({ counterUsd: "7.14", paymentsUsd: "3.5", totalUsd: "10.64" });
  });

  it("a full refund cancels the card", async () => {
    const { s, invoice } = await transferSale();
    const line = await prisma.invoiceLine.findFirstOrThrow({ where: { invoiceId: invoice.id } });
    const note = await refundAtCounter({
      invoiceId: invoice.id,
      accountId: s.accountId,
      returnToStock: true,
      lines: [{ invoiceLineId: line.id, quantity: "1", warehouseId: s.warehouseId }],
    });
    await prisma.invoice.update({ where: { id: note.id }, data: { date: on("2026-05-12") } });

    expect((await runBankRateDifference(may)).counterUsd).toBe("0");
  });

  it("outside the period is not counted", async () => {
    await transferSale("2026-04-10");
    await transferPayment("2026-04-12");

    expect(await runBankRateDifference(may)).toEqual({ counterUsd: "0", paymentsUsd: "0", totalUsd: "0" });
  });

  it("purchases never count", async () => {
    await transferPayment("2026-05-12", { direction: "PURCHASE" });

    expect(await runBankRateDifference(may)).toEqual({ counterUsd: "0", paymentsUsd: "0", totalUsd: "0" });
  });

  it("the period is half-open: from is counted, to is not", async () => {
    await transferSale(may.from);
    await transferSale(may.to);
    await transferPayment(may.from);
    await transferPayment(may.to);

    expect(await runBankRateDifference(may)).toEqual({ counterUsd: "7.14", paymentsUsd: "3.5", totalUsd: "10.64" });
  });
});
