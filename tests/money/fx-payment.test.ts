import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeThirdParty } from "../helpers/fixtures";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { createAccount } from "@/modules/banking/service";
import { registerPayment } from "@/modules/invoices/service";

// ---------------------------------------------------------------------------
// Cross-currency payment and realized FX gain/loss (spec §3.5.7).
//
// Before Phase 3.5 `payInvoice` hard-blocked `invoice.currency !== account.currency`
// with CURRENCY_MISMATCH — which meant the app could not express the ordinary
// case of settling a dollar bill out of a dinar till. Now it takes a rate, and
// the difference between what the obligation was BOOKED at and what the cash was
// actually WORTH is stored once, on the allocation.
//
// `resetDb` seeds USD @ 5 from the epoch (mirroring prisma/seed.ts), so a test
// that wants a specific rate records a newer row over the top of it.
// ---------------------------------------------------------------------------

const on = (day: string) => new Date(`${day}T00:00:00.000Z`);

function putRate(currency: "USD" | "AED", day: string, rateToBase: string) {
  return prisma.exchangeRate.create({
    data: { currency, effectiveFrom: on(day), rateToBase: dec(rateToBase) },
  });
}

const allocationOf = async (invoiceId: string) =>
  prisma.paymentAllocation.findFirstOrThrow({ where: { invoiceId } });

describe("cross-currency payment", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("a USD invoice is payable from an LYD account, and the cash leg is converted", async () => {
    await putRate("USD", "2020-01-01", "9");
    const usd = await setupSale({ currency: "USD" });
    const { invoice } = await makeValidatedInvoice(usd, [{ quantity: 1, unitPrice: 100 }], "USD");

    // A dinar till — the base currency, which is what this business actually
    // holds most of its cash in.
    const lyd = await createAccount({
      name: "الصندوق",
      type: "CASH",
      currency: "LYD",
      isDefault: false,
    });

    await registerPayment({
      customerId: usd.customerId,
      accountId: lyd.id,
      // Cash at today's cash rate — 1 USD buys 9 LYD. The method decides the
      // rate on this pair (Phase 1c); a typed one is ignored.
      rateType: "CASH",
      allocations: [{ invoiceId: invoice.id, amount: "100" }],
    });

    // The invoice is settled in ITS currency…
    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(after.status).toBe("PAID");
    expect(after.paidAmount.equals(dec(100))).toBe(true);

    // …while 900 dinars genuinely arrived in the dinar account.
    const cash = await prisma.bankAccount.findUniqueOrThrow({ where: { id: lyd.id } });
    expect(cash.balance.equals(dec(900))).toBe(true);
  });

  it("records no FX gain when the rate has not moved since the invoice", async () => {
    await putRate("USD", "2020-01-01", "9");
    const usd = await setupSale({ currency: "USD" });
    const { invoice } = await makeValidatedInvoice(usd, [{ quantity: 1, unitPrice: 100 }], "USD");
    const lyd = await createAccount({ name: "ص", type: "CASH", currency: "LYD", isDefault: false });

    await registerPayment({
      customerId: usd.customerId,
      accountId: lyd.id,
      rateType: "CASH",
      allocations: [{ invoiceId: invoice.id, amount: "100" }],
    });

    const alloc = await allocationOf(invoice.id);
    expect(alloc.amountBase.equals(dec(900))).toBe(true);
    expect(alloc.fxGainLossBase.equals(dec(0))).toBe(true);
  });

  it("a receivable settled at a HIGHER rate is a realized gain", async () => {
    // Sold when the dollar was 9; collected when it was 9.5. We received 950
    // dinars against a 900-dinar obligation — 50 dinars of real money.
    await putRate("USD", "2020-01-01", "9");
    const usd = await setupSale({ currency: "USD" });
    const { invoice } = await makeValidatedInvoice(usd, [{ quantity: 1, unitPrice: 100 }], "USD");
    const lyd = await createAccount({ name: "ص", type: "CASH", currency: "LYD", isDefault: false });
    // The dollar's cash rate has moved to 9.5 by the day they pay.
    await prisma.exchangeRate.create({
      data: { currency: "USD", effectiveFrom: new Date(), rateToBase: dec("9.5") },
    });

    await registerPayment({
      customerId: usd.customerId,
      accountId: lyd.id,
      rateType: "CASH",
      allocations: [{ invoiceId: invoice.id, amount: "100" }],
    });

    const alloc = await allocationOf(invoice.id);
    expect(alloc.amountBase.equals(dec(950))).toBe(true);
    expect(alloc.fxGainLossBase.equals(dec(50))).toBe(true);

    // The invoice's own frozen base total is untouched — the gain lives on the
    // settlement, not by restating what was billed.
    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(after.totalBase.equals(dec(900))).toBe(true);
    expect(after.paidAmountBase.equals(dec(950))).toBe(true);
  });

  it("a receivable settled at a LOWER rate is a realized loss", async () => {
    await putRate("USD", "2020-01-01", "9");
    const usd = await setupSale({ currency: "USD" });
    const { invoice } = await makeValidatedInvoice(usd, [{ quantity: 1, unitPrice: 100 }], "USD");
    const lyd = await createAccount({ name: "ص", type: "CASH", currency: "LYD", isDefault: false });
    // The dollar's cash rate has moved to 8.5 by the day they pay.
    await prisma.exchangeRate.create({
      data: { currency: "USD", effectiveFrom: new Date(), rateToBase: dec("8.5") },
    });

    await registerPayment({
      customerId: usd.customerId,
      accountId: lyd.id,
      rateType: "CASH",
      allocations: [{ invoiceId: invoice.id, amount: "100" }],
    });

    const alloc = await allocationOf(invoice.id);
    expect(alloc.fxGainLossBase.equals(dec(-50))).toBe(true);
  });

  it("refuses to settle invoices in different currencies from one payment", async () => {
    // One real cash-in cannot honestly settle a USD bill and an LYD bill at a
    // single rate; guessing would mis-state one of them.
    await putRate("USD", "2020-01-01", "9");
    const customer = await makeThirdParty();
    const lydSetup = { ...(await setupSale()), customerId: customer.id };
    const usdSetup = { ...(await setupSale({ currency: "USD" })), customerId: customer.id };

    const lydInvoice = await makeValidatedInvoice(lydSetup, [{ quantity: 1, unitPrice: 100 }], "LYD");
    const usdInvoice = await makeValidatedInvoice(usdSetup, [{ quantity: 1, unitPrice: 100 }], "USD");

    await expect(
      registerPayment({
        customerId: customer.id,
        accountId: lydSetup.accountId,
        allocations: [
          { invoiceId: lydInvoice.invoice.id, amount: "10" },
          { invoiceId: usdInvoice.invoice.id, amount: "10" },
        ],
      }),
    ).rejects.toMatchObject({ code: "MIXED_CURRENCIES" });
  });

  it("freezes the base value of every cash ledger row", async () => {
    // The seam: `postTransaction` computes it, so no call site can forget.
    await putRate("USD", "2020-01-01", "9");
    const usd = await createAccount({
      name: "USD",
      type: "CASH",
      currency: "USD",
      isDefault: false,
      openingBalance: "1000",
    });

    const opening = await prisma.accountTransaction.findFirstOrThrow({
      where: { accountId: usd.id, type: "OPENING" },
    });
    expect(opening.exchangeRate.equals(dec(9))).toBe(true);
    expect(opening.amountDeltaBase.equals(dec(9000))).toBe(true);
  });
});
