import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { createAccount, getVoucherForPrint } from "@/modules/banking/service";
import { getInvoiceForPrint } from "@/modules/invoices/service/invoice-reads";
import { registerPayment } from "@/modules/invoices/service";
import { rateLabel } from "@/modules/money/rate-label";
import en from "@/lib/i18n/dictionaries/en";

// A document states the rate its dinars were taken at.

const rate = (type: "CASH", rateToBase: string) =>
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

  it("a paid USD invoice lists each dinar payment with its rate", async () => {
    const { setup, invoice, lyd } = await usdInvoice();
    await registerPayment({
      customerId: setup.customerId,
      accountId: lyd.id,
      rate: "7.5",
      allocations: [{ invoiceId: invoice.id, amount: "1000" }],
    });
    const read = await getInvoiceForPrint(invoice.id);
    expect(read!.invoice.dinarPayments).toEqual([
      { amount: "7500.00", currency: "LYD", rateType: null, rate: "7.5" },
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

});

describe("the voucher read", () => {
  it("states the rate its allocation used", async () => {
    const { setup, invoice, lyd } = await usdInvoice();
    await registerPayment({
      customerId: setup.customerId,
      accountId: lyd.id,
      rate: "7.5",
      allocations: [{ invoiceId: invoice.id, amount: "1000" }],
    });
    const txn = await prisma.accountTransaction.findFirstOrThrow({ where: { accountId: lyd.id } });
    const read = await getVoucherForPrint(txn.id);
    expect(read!.voucher.main).toMatchObject({ amount: "1000", rate: "1 USD = 7.5 LYD" });
    // Said once: the old cash-or-bank line is for the payments that had one.
    expect(read!.voucher.rate).toBeNull();
  });

  it("states none when no currency was crossed", async () => {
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
    expect(rateLabel(null, "7", en)).toBe("7.00");
    // The printed amount must equal amount × printed rate: no rounding to 2.
    expect(rateLabel("CASH", "4.8363", en)).toBe("Cash 4.8363");
    expect(rateLabel("CASH", "7.500000", en)).toBe("Cash 7.50");
    expect(rateLabel("CASH", "0.142857", en)).toBe("Cash 0.142857");
    expect(rateLabel("CASH", "0.1428571429", en)).toBe("Cash 0.142857");
  });
});
