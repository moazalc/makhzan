import { perMain } from "../helpers/rates";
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
// `resetDb` seeds 5 dinars to the dollar from the epoch (mirroring prisma/seed.ts), so a test
// that wants a specific rate records a newer row over the top of it.
// ---------------------------------------------------------------------------

const on = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** So many dinars to the dollar, from `day`. */
function putRate(day: string, perDollar: string) {
  return prisma.currencyRate.create({
    data: { currency: "LYD", effectiveFrom: on(day), rateToMain: perMain(perDollar) },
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
    await putRate("2020-01-01", "9");
    const usd = await setupSale({ currency: "USD" });
    const { invoice } = await makeValidatedInvoice(usd, [{ quantity: 1, unitPrice: 100 }], "USD");

    // A dinar till: what this business actually holds most of its cash in.
    const lyd = await createAccount({
      name: "الصندوق",
      type: "CASH",
      currency: "LYD",
      isDefault: false,
    });

    await registerPayment({
      customerId: usd.customerId,
      accountId: lyd.id,
      // 1 USD buys 9 LYD.
      rate: "9",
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

  it.each(["9", "9.5", "8.5"])("dollars paid in dinars at %s clear exactly what they are worth", async (rate) => {
    // The debt is in dollars and dollars is what it clears: a rate that moved is
    // no gain or loss until those dinars are exchanged or spent.
    await putRate("2020-01-01", "9");
    const usd = await setupSale({ currency: "USD" });
    const { invoice } = await makeValidatedInvoice(usd, [{ quantity: 1, unitPrice: 100 }], "USD");
    const lyd = await createAccount({ name: "ص", type: "CASH", currency: "LYD", isDefault: false });
    await prisma.currencyRate.create({
      data: { currency: "LYD", effectiveFrom: new Date(), rateToMain: perMain(rate) },
    });

    await registerPayment({
      customerId: usd.customerId,
      accountId: lyd.id,
      rate,
      allocations: [{ invoiceId: invoice.id, amount: "100" }],
    });

    const alloc = await allocationOf(invoice.id);
    expect(alloc.amountMain!.equals(dec(100))).toBe(true);
    expect(alloc.fxGainLossMain!.equals(dec(0))).toBe(true);
    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(after.totalMain!.equals(dec(100))).toBe(true);
    expect(after.paidAmountMain!.equals(dec(100))).toBe(true);
  });

  it.each([
    ["8", "12.50"],
    ["12", "-8.33"],
  ])("a dinar debt booked at 10 and collected at %s is a gain or loss of %s", async (rate, difference) => {
    await putRate("2020-01-01", "10");
    const lyd = await setupSale();
    const { invoice } = await makeValidatedInvoice(lyd, [{ quantity: 1, unitPrice: 500 }]);
    await prisma.currencyRate.create({
      data: { currency: "LYD", effectiveFrom: new Date(), rateToMain: perMain(rate) },
    });
    await registerPayment({
      customerId: lyd.customerId,
      accountId: lyd.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "500" }],
    });

    expect((await allocationOf(invoice.id)).fxGainLossMain!.toFixed(2)).toBe(difference);
  });

  it("refuses to settle invoices in different currencies from one payment", async () => {
    // One real cash-in cannot honestly settle a USD bill and an LYD bill at a
    // single rate; guessing would mis-state one of them.
    await putRate("2020-01-01", "9");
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

  it("freezes the value of every cash ledger row", async () => {
    // The seam: `postTransaction` computes it, so no call site can forget.
    await putRate("2020-01-01", "9");
    const lyd = await createAccount({
      name: "LYD",
      type: "CASH",
      currency: "LYD",
      isDefault: false,
      openingBalance: "1000",
    });

    const opening = await prisma.accountTransaction.findFirstOrThrow({
      where: { accountId: lyd.id, type: "OPENING" },
    });
    expect(opening.rateToMain!.equals(perMain(9))).toBe(true);
    expect(opening.amountDeltaMain!.equals(dec("111.11"))).toBe(true);
  });
});
