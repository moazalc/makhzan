import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { createAccount } from "@/modules/banking/service";
import { registerPayment } from "@/modules/invoices/service";
import { businessDayStart } from "@/lib/reports/period";
import { runChecks } from "@/lib/reconcile/run";
import { USD_CHECKS } from "@/lib/reconcile/checks";

// ---------------------------------------------------------------------------
// A USD debt paid in dinars, by cash or by transfer (Phase 1c, Decisions 4–8).
//
// The method decides the rate: cash at today's cash rate, transfer at today's
// bank rate (مصرف) — never a typed one. A transfer brings in more dinars than
// the debt was worth at the cash rate; that gap is the bank rate difference,
// booked on its own (`bankRateDiffUsd`) so the realised FX of a dollar debt
// paid at the dollar's own rate stays 0.
// ---------------------------------------------------------------------------

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { registerPaymentAction, registerBulkPaymentAction } = await import("@/modules/invoices/actions");

const str = (value: Prisma.Decimal | null) => (value === null ? null : value.toFixed(2));

const rate = (type: "CASH" | "BANK", rateToBase: string, effectiveFrom = new Date()) =>
  prisma.exchangeRate.create({ data: { currency: "USD", type, effectiveFrom, rateToBase: dec(rateToBase) } });

// Rates are stamped to the millisecond, so two typed back to back can tie; the
// one a test treats as older is stamped a second earlier.
const aSecondAgo = () => new Date(Date.now() - 1000);

const lydAccount = () =>
  createAccount({ name: "مصرف الجمهورية", type: "CURRENT", currency: "LYD", isDefault: false });

const balanceOf = async (id: string) =>
  str((await prisma.bankAccount.findUniqueOrThrow({ where: { id } })).balance);

const allocationOf = (invoiceId: string) =>
  prisma.paymentAllocation.findFirstOrThrow({ where: { invoiceId } });

/** Cash 7 on file before the invoice, so it is booked at 7; a USD invoice per amount. */
async function usdDebt(amounts: number[] = [1000]) {
  await rate("CASH", "7");
  const setup = await setupSale({ currency: "USD" });
  const invoices = [];
  for (const amount of amounts) {
    invoices.push((await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: amount }], "USD")).invoice);
  }
  const lyd = await lydAccount();
  return { setup, invoices, lyd };
}

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("paying a USD debt in dinars", () => {
  it("transfer pays at the bank rate and books the gap on its own", async () => {
    const { setup, invoices, lyd } = await usdDebt();
    await rate("BANK", "7.5");

    await registerPayment({
      customerId: setup.customerId,
      accountId: lyd.id,
      rateType: "BANK",
      allocations: [{ invoiceId: invoices[0]!.id, amount: "1000" }],
    });

    expect(await balanceOf(lyd.id)).toBe("7500.00");
    const alloc = await allocationOf(invoices[0]!.id);
    expect(alloc.rateType).toBe("BANK");
    expect(alloc.usdRate?.toString()).toBe("7");
    expect(str(alloc.amountUsd)).toBe("1071.43");
    expect(str(alloc.bankRateDiffUsd)).toBe("71.43");
    expect(str(alloc.fxGainLossUsd)).toBe("0.00");
    expect(str(alloc.fxGainLossBase)).toBe("0.00");
  });

  it("a transfer at a bank rate the server no longer uses is refused", async () => {
    const { setup, invoices, lyd } = await usdDebt();
    await rate("BANK", "7.5", aSecondAgo());
    // The form showed 7.5; a newer bank rate was entered before it was sent.
    await rate("BANK", "7.6");

    await expect(
      registerPayment({
        customerId: setup.customerId,
        accountId: lyd.id,
        rateType: "BANK",
        shownRate: "7.5",
        allocations: [{ invoiceId: invoices[0]!.id, amount: "1000" }],
      }),
    ).rejects.toMatchObject({ code: "BANK_RATE_CHANGED" });
    expect(await prisma.paymentAllocation.count()).toBe(0);
    expect(await balanceOf(lyd.id)).toBe("0.00");
  });

  it("a backdated transfer is not judged against today's shown rate", async () => {
    // The form shows TODAY's bank rate; a payment dated yesterday is settled at
    // yesterday's, which the form never claimed to show.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-29T08:00:00.000Z"));
    await rate("CASH", "7", new Date("2026-11-28T06:00:00.000Z"));
    await rate("BANK", "7.5", new Date("2026-11-28T07:00:00.000Z"));
    await rate("BANK", "7.6", new Date("2026-11-29T07:00:00.000Z"));
    const setup = await setupSale({ currency: "USD" });
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000 }], "USD");
    const lyd = await lydAccount();

    await registerPayment({
      customerId: setup.customerId,
      accountId: lyd.id,
      rateType: "BANK",
      shownRate: "7.6",
      date: "2026-11-28",
      allocations: [{ invoiceId: invoice.id, amount: "1000" }],
    });

    expect(await balanceOf(lyd.id)).toBe("7500.00");
  });

  it("the payment dialog sends the rate it showed, and a changed one is refused", async () => {
    const { setup, invoices, lyd } = await usdDebt();
    await rate("BANK", "7.5", aSecondAgo());
    await rate("BANK", "7.6");
    const form = new FormData();
    form.set("accountId", lyd.id);
    form.set("rateType", "BANK");
    form.set("shownRate", "7.5");
    form.set("amount", "1000");

    const state = await registerPaymentAction(invoices[0]!.id, setup.customerId, {}, form);

    expect(state.errors?._form?.[0]).toBe("BANK_RATE_CHANGED");
    expect(await prisma.paymentAllocation.count()).toBe(0);
  });

  it("the multi-invoice screen sends the rate it showed, and a changed one is refused", async () => {
    const { setup, invoices, lyd } = await usdDebt([600, 400]);
    await rate("BANK", "7.5", aSecondAgo());
    await rate("BANK", "7.6");
    const form = new FormData();
    form.set(
      "payload",
      JSON.stringify({
        customerId: setup.customerId,
        accountId: lyd.id,
        rateType: "BANK",
        shownRate: "7.5",
        allocations: [
          { invoiceId: invoices[0]!.id, amount: "600" },
          { invoiceId: invoices[1]!.id, amount: "400" },
        ],
      }),
    );

    const state = await registerBulkPaymentAction("SALE", {}, form);

    expect(state.errors?._form?.[0]).toBe("BANK_RATE_CHANGED");
    expect(await prisma.paymentAllocation.count()).toBe(0);
  });

  it("a transfer at the bank rate the form showed goes through", async () => {
    const { setup, invoices, lyd } = await usdDebt();
    await rate("BANK", "7.5");

    await registerPayment({
      customerId: setup.customerId,
      accountId: lyd.id,
      rateType: "BANK",
      shownRate: "7.50",
      allocations: [{ invoiceId: invoices[0]!.id, amount: "1000" }],
    });

    expect(await balanceOf(lyd.id)).toBe("7500.00");
  });

  it("cash pays at the cash rate", async () => {
    const { setup, invoices, lyd } = await usdDebt();
    await rate("BANK", "7.5");

    await registerPayment({
      customerId: setup.customerId,
      accountId: lyd.id,
      rateType: "CASH",
      allocations: [{ invoiceId: invoices[0]!.id, amount: "1000" }],
    });

    expect(await balanceOf(lyd.id)).toBe("7000.00");
    const alloc = await allocationOf(invoices[0]!.id);
    expect(alloc.rateType).toBe("CASH");
    expect(alloc.bankRateDiffUsd).toBeNull();
    expect(str(alloc.fxGainLossUsd)).toBe("0.00");
  });

  it("a typed rate is ignored when the method decides", async () => {
    const { setup, invoices, lyd } = await usdDebt();

    await registerPayment({
      customerId: setup.customerId,
      accountId: lyd.id,
      rate: "9",
      rateType: "CASH",
      allocations: [{ invoiceId: invoices[0]!.id, amount: "1000" }],
    });

    expect(await balanceOf(lyd.id)).toBe("7000.00");
  });

  it("yesterday's bank rate is not today's", async () => {
    const { setup, invoices, lyd } = await usdDebt();
    const yesterday = new Date(businessDayStart(new Date(), "Africa/Tripoli").getTime() - 60_000);
    await rate("BANK", "7.5", yesterday);

    await expect(
      registerPayment({
        customerId: setup.customerId,
        accountId: lyd.id,
        rateType: "BANK",
        allocations: [{ invoiceId: invoices[0]!.id, amount: "1000" }],
      }),
    ).rejects.toMatchObject({ code: "NO_BANK_RATE_TODAY" });
  });

  it("a transfer dated today (date-only) finds a bank rate entered later that day", async () => {
    // 10:00 in Tripoli. The date picker sends "2026-11-29", which parses to UTC
    // midnight — 02:00 local, before the 09:00 bank rate was entered.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-29T08:00:00.000Z"));
    await rate("CASH", "7", new Date("2026-11-28T08:00:00.000Z"));
    const setup = await setupSale({ currency: "USD" });
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000 }], "USD");
    const lyd = await lydAccount();
    await rate("BANK", "7.5", new Date("2026-11-29T07:00:00.000Z"));

    await registerPayment({
      customerId: setup.customerId,
      accountId: lyd.id,
      rateType: "BANK",
      date: "2026-11-29",
      allocations: [{ invoiceId: invoice.id, amount: "1000" }],
    });

    expect(await balanceOf(lyd.id)).toBe("7500.00");
    expect(str((await allocationOf(invoice.id)).bankRateDiffUsd)).toBe("71.43");
  });

  it("a later bank rate does not touch a cash payment", async () => {
    const { setup, invoices, lyd } = await usdDebt();
    await rate("BANK", "7.5", new Date(Date.now() + 1));

    await registerPayment({
      customerId: setup.customerId,
      accountId: lyd.id,
      rateType: "CASH",
      allocations: [{ invoiceId: invoices[0]!.id, amount: "1000" }],
    });

    expect(await balanceOf(lyd.id)).toBe("7000.00");
    expect((await allocationOf(invoices[0]!.id)).usdRate?.toString()).toBe("7");
  });

  it("bulk transfer splits the gap per invoice", async () => {
    const { setup, invoices, lyd } = await usdDebt([600, 400]);
    await rate("BANK", "7.5");

    await registerPayment({
      customerId: setup.customerId,
      accountId: lyd.id,
      rateType: "BANK",
      allocations: [
        { invoiceId: invoices[0]!.id, amount: "600" },
        { invoiceId: invoices[1]!.id, amount: "400" },
      ],
    });

    expect(await balanceOf(lyd.id)).toBe("7500.00");
    expect(str((await allocationOf(invoices[0]!.id)).bankRateDiffUsd)).toBe("42.86");
    expect(str((await allocationOf(invoices[1]!.id)).bankRateDiffUsd)).toBe("28.57");
  });

  it("no method needed for an LYD invoice", async () => {
    await rate("CASH", "7");
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 700 }]);

    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "700" }],
    });

    const alloc = await allocationOf(invoice.id);
    expect(alloc.rateType).toBeNull();
    expect(alloc.bankRateDiffUsd).toBeNull();
  });

  it("a typed rate still applies where no method is asked", async () => {
    // An LYD sale invoice paid from a USD account: not a USD debt paid in
    // dinars, so no cash-or-transfer — the typed LYD→USD rate decides.
    await rate("CASH", "7");
    await rate("BANK", "7.5");
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 700 }]);
    const usd = await createAccount({ name: "Dollars", type: "CASH", currency: "USD", isDefault: false });

    await registerPayment({
      customerId: setup.customerId,
      accountId: usd.id,
      rate: "0.125",
      allocations: [{ invoiceId: invoice.id, amount: "700" }],
    });

    expect(await balanceOf(usd.id)).toBe("87.50");
    const alloc = await allocationOf(invoice.id);
    expect(alloc.rateType).toBeNull();
    expect(alloc.bankRateDiffUsd).toBeNull();
    // 87.50 USD at the cash rate 7.
    expect(str(alloc.amountBase)).toBe("612.50");
  });

  it("the method is required for a USD debt paid in dinars", async () => {
    const { setup, invoices, lyd } = await usdDebt();

    await expect(
      registerPayment({
        customerId: setup.customerId,
        accountId: lyd.id,
        rate: "7",
        allocations: [{ invoiceId: invoices[0]!.id, amount: "1000" }],
      }),
    ).rejects.toMatchObject({ code: "PAYMENT_METHOD_REQUIRED" });
  });
});

describe("payment bank rate difference reconcile", () => {
  const measureFailures = async () =>
    (await runChecks(prisma, USD_CHECKS)).find((r) => r.key === "usd-measure")!.failures;

  async function transfer(amounts: number[] = [1000]) {
    const debt = await usdDebt(amounts);
    await rate("BANK", "7.5");
    await registerPayment({
      customerId: debt.setup.customerId,
      accountId: debt.lyd.id,
      rateType: "BANK",
      allocations: debt.invoices.map((i, n) => ({ invoiceId: i.id, amount: String(amounts[n]) })),
    });
    return debt;
  }

  it("transfers, single and split, pass the checks", async () => {
    await transfer([600, 400]);
    expect(await measureFailures()).toEqual([]);
  });

  it("a backdated transfer measures against the cash rate its day ended on", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-29T08:00:00.000Z"));
    await rate("CASH", "7", new Date("2026-11-28T06:00:00.000Z"));
    await rate("BANK", "7.5", new Date("2026-11-28T07:00:00.000Z"));
    // A later cash rate the same day: the day ENDED on 7.2.
    await rate("CASH", "7.2", new Date("2026-11-28T13:00:00.000Z"));
    const setup = await setupSale({ currency: "USD" });
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000 }], "USD");
    const lyd = await lydAccount();

    await registerPayment({
      customerId: setup.customerId,
      accountId: lyd.id,
      rateType: "BANK",
      date: "2026-11-28",
      allocations: [{ invoiceId: invoice.id, amount: "1000" }],
    });

    const alloc = await allocationOf(invoice.id);
    expect(alloc.usdRate?.toString()).toBe("7.2");
    // (7500 − 7200) ÷ 7.2
    expect(str(alloc.bankRateDiffUsd)).toBe("41.67");
    expect(await measureFailures()).toEqual([]);
  });

  it("a bank rate difference that drifts with its FX figure is caught", async () => {
    const { invoices } = await transfer();
    const alloc = await allocationOf(invoices[0]!.id);
    // Moved together, the FX check (which subtracts the gap) still balances.
    await prisma.paymentAllocation.update({
      where: { id: alloc.id },
      data: {
        bankRateDiffUsd: alloc.bankRateDiffUsd!.plus("1"),
        fxGainLossUsd: alloc.fxGainLossUsd!.minus("1"),
      },
    });

    expect(await measureFailures()).toEqual([
      expect.objectContaining({
        table: "PaymentAllocation",
        id: alloc.id,
        column: "bankRateDiffUsd",
        expected: "71.43",
      }),
    ]);
  });

  it("a transfer with no bank rate difference is caught", async () => {
    const { invoices } = await transfer();
    const alloc = await allocationOf(invoices[0]!.id);
    await prisma.paymentAllocation.update({
      where: { id: alloc.id },
      data: { bankRateDiffUsd: null, fxGainLossUsd: alloc.fxGainLossUsd!.plus(alloc.bankRateDiffUsd!) },
    });

    expect(await measureFailures()).toEqual([
      expect.objectContaining({ table: "PaymentAllocation", id: alloc.id, column: "bankRateDiffUsd" }),
    ]);
  });
});
