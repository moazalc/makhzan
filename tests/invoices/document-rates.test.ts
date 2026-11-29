import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { applyMovement } from "@/modules/warehouses/service";
import { createAccount, getVoucherForPrint } from "@/modules/banking/service";
import { getInvoiceForPrint } from "@/modules/invoices/service/invoice-reads";
import { registerPayment, sellAtCounter } from "@/modules/invoices/service";
import { rateLabel } from "@/modules/money/rate-label";
import en from "@/lib/i18n/dictionaries/en";

// Phase 1c, Decision 11: a document states the rate its dinars were computed
// at — once, and never both the cash and the bank rate.

const rate = (type: "CASH" | "BANK", rateToBase: string) =>
  prisma.exchangeRate.create({
    data: { currency: "USD", type, effectiveFrom: new Date(Date.now() - 3_600_000), rateToBase: dec(rateToBase) },
  });

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

async function usdInvoice() {
  await rate("CASH", "7");
  const setup = await setupSale({ currency: "USD" });
  const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000 }], "USD");
  const lyd = await createAccount({ name: "مصرف", type: "CURRENT", currency: "LYD", isDefault: false });
  return { setup, invoice, lyd };
}

describe("the invoice read", () => {
  it("an unpaid USD invoice has no dinar payments to print", async () => {
    const { invoice } = await usdInvoice();
    const read = await getInvoiceForPrint(invoice.id);
    expect(read!.invoice.dinarPayments).toEqual([]);
  });

  it("a paid USD invoice lists each dinar payment with its rate type", async () => {
    const { setup, invoice, lyd } = await usdInvoice();
    await rate("BANK", "7.5");
    await registerPayment({
      customerId: setup.customerId,
      accountId: lyd.id,
      rateType: "BANK",
      allocations: [{ invoiceId: invoice.id, amount: "1000" }],
    });
    const read = await getInvoiceForPrint(invoice.id);
    expect(read!.invoice.dinarPayments).toEqual([
      { amount: "7500.00", currency: "LYD", rateType: "BANK", rate: "7.5" },
    ]);
  });

  it("a payment in the invoice's own currency is not a dinar payment", async () => {
    const { setup, invoice } = await usdInvoice();
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "1000" }],
    });
    const read = await getInvoiceForPrint(invoice.id);
    expect(read!.invoice.dinarPayments).toEqual([]);
  });

  it("an LYD invoice paid from a USD account is not a dinar payment", async () => {
    await rate("CASH", "7");
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 700 }]);
    const usd = await createAccount({ name: "Dollars", type: "CASH", currency: "USD", isDefault: false });
    await registerPayment({
      customerId: setup.customerId,
      accountId: usd.id,
      rate: "0.142857",
      allocations: [{ invoiceId: invoice.id, amount: "700" }],
    });
    const read = await getInvoiceForPrint(invoice.id);
    expect(read!.invoice.dinarPayments).toEqual([]);
  });

  it("a counter sale carries its price rate", async () => {
    await rate("BANK", "7.5");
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
    const sale = await sellAtCounter({
      warehouseId: setup.warehouseId,
      accountId: setup.accountId,
      currency: "LYD",
      rateType: "BANK",
      discountPct: "0",
      lines: [
        { productId: setup.productId, description: "Part", quantity: "1", unitPrice: "500", discountPct: "0", taxRate: "0" },
      ],
    });
    const read = await getInvoiceForPrint(sale.id);
    expect(read!.invoice.priceRateType).toBe("BANK");
    expect(read!.invoice.priceRate?.toString()).toBe("7.5");
  });
});

describe("the voucher read", () => {
  it("states the rate type and rate its allocation used", async () => {
    const { setup, invoice, lyd } = await usdInvoice();
    await rate("BANK", "7.5");
    await registerPayment({
      customerId: setup.customerId,
      accountId: lyd.id,
      rateType: "BANK",
      allocations: [{ invoiceId: invoice.id, amount: "1000" }],
    });
    const txn = await prisma.accountTransaction.findFirstOrThrow({ where: { accountId: lyd.id } });
    const read = await getVoucherForPrint(txn.id);
    expect(read!.voucher.rate).toEqual({ type: "BANK", value: "7.5" });
  });

  it("states none when the payment had no method", async () => {
    const { setup, invoice } = await usdInvoice();
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "1000" }],
    });
    const txn = await prisma.accountTransaction.findFirstOrThrow({ where: { accountId: setup.accountId } });
    expect((await getVoucherForPrint(txn.id))!.voucher.rate).toBeNull();
  });
});

describe("rateLabel", () => {
  it("names the type and the rate, at least two places and at most six", () => {
    expect(rateLabel("BANK", "7.5", en)).toBe("Bank (مصرف) 7.50");
    expect(rateLabel(null, "7", en)).toBe("Cash 7.00");
    // The printed amount must equal amount × printed rate: no rounding to 2.
    expect(rateLabel("CASH", "4.8363", en)).toBe("Cash 4.8363");
    expect(rateLabel("CASH", "7.500000", en)).toBe("Cash 7.50");
    expect(rateLabel("CASH", "0.142857", en)).toBe("Cash 0.142857");
    expect(rateLabel("CASH", "0.1428571429", en)).toBe("Cash 0.142857");
  });
});
