import { perMain } from "../helpers/rates";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { createAccount } from "@/modules/banking/service";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { rateMoment, rateOn } from "@/lib/fx";
import { crossRate } from "@/lib/cross-rate";
import { businessIsoDay } from "@/lib/reports/period";
import {
  confirmOrder,
  createCreditNote,
  createInvoiceFromOrder,
  createOrder,
  getInvoiceCreditables,
  registerPayment,
} from "@/modules/invoices/service";
import {
  correctExchangeRate,
  getLatestRates,
  getRateUsage,
  listExchangeRates,
  MoneyError,
  recordExchangeRate,
} from "@/modules/money/service";

// ---------------------------------------------------------------------------
// Rates by the moment, the one rate on every document, and corrections.
//
// The street rate can move within a day, so a rate takes effect from a moment
// and a day can hold several. A typo is not fixed by a newer rate (that would
// say the market moved) but by a CORRECTION, which replaces the wrong row from
// the same moment, moves the drafts that froze it, and lists what is already
// posted: that is undone and entered again by hand.
// ---------------------------------------------------------------------------

const at = (iso: string) => new Date(iso);
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

/** So many dinars to the dollar, from a moment. */
function putRate(effectiveFrom: Date, perDollar: string) {
  return prisma.currencyRate.create({
    data: { currency: "LYD", effectiveFrom, rateToMain: perMain(perDollar) },
  });
}

const line = (productId: string, unitPrice = "100") => ({
  productId,
  description: "Line",
  quantity: "1",
  unitPrice,
  discountPct: "0",
  taxRate: "0",
});

describe("rateMoment", () => {
  it("reads a backdated day at its end, and today at now", () => {
    const now = at("2026-10-27T10:30:00.000Z");
    expect(rateMoment(at("2026-10-20T00:00:00.000Z"), now).toISOString()).toBe(
      "2026-10-20T23:59:59.999Z",
    );
    expect(rateMoment(at("2026-10-27T00:00:00.000Z"), now)).toEqual(now);
    // A future date can't read a rate nobody has typed yet.
    expect(rateMoment(at("2026-11-02T00:00:00.000Z"), now)).toEqual(now);
  });
});

describe("several rates in one day", () => {
  beforeEach(async () => {
    await resetDb();
    await prisma.currencyRate.deleteMany();
    await asSuperAdmin();
  });

  it("a backdated day reads the last rate that day ended on", async () => {
    await putRate(at("2026-07-20T08:00:00.000Z"), "9");
    await putRate(at("2026-07-20T14:00:00.000Z"), "9.4");
    await putRate(at("2026-07-21T08:00:00.000Z"), "9.8");

    expect((await rateOn("LYD", at("2026-07-20T00:00:00.000Z"))).equals(perMain("9.4"))).toBe(true);
  });

  it("today reads the rate in force right now", async () => {
    await putRate(minutesAgo(120), "9");
    await putRate(minutesAgo(10), "9.4");
    const today = new Date(new Date().toISOString().slice(0, 10));

    expect((await rateOn("LYD", today)).equals(perMain("9.4"))).toBe(true);
  });

  it("records a second rate on the same day instead of refusing it", async () => {
    // Today in the business timezone — what the form's date picker sends.
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Tripoli" }).format(new Date());
    await recordExchangeRate({ currency: "LYD", effectiveFrom: day, rate: "9", per: "main" });
    await recordExchangeRate({ currency: "LYD", effectiveFrom: day, rate: "9.2", per: "main" });

    expect(await prisma.currencyRate.count({ where: { currency: "LYD" } })).toBe(2);
    expect((await rateOn("LYD", new Date())).equals(perMain("9.2"))).toBe(true);
  });

  describe("just after midnight in Tripoli", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("the form's default day is the Tripoli day", () => {
      expect(businessIsoDay(new Date("2026-11-29T23:00:00.000Z"), "Africa/Tripoli")).toBe("2026-11-30");
      expect(businessIsoDay(new Date("2026-11-29T21:00:00.000Z"), "Africa/Tripoli")).toBe("2026-11-29");
    });

    it("yesterday's local date is backfilled, not taken as today", async () => {
      // 01:00 on 30 Nov in Tripoli is still 29 Nov in UTC.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-11-29T23:00:00.000Z"));

      const yesterday = await recordExchangeRate({ currency: "LYD", effectiveFrom: "2026-11-29", rate: "9", per: "main" });
      expect(yesterday.effectiveFrom.toISOString()).toBe("2026-11-29T00:00:00.000Z");

      const today = await recordExchangeRate({ currency: "LYD", effectiveFrom: "2026-11-30", rate: "9.1", per: "main" });
      expect(today.effectiveFrom.toISOString()).toBe("2026-11-29T23:00:00.000Z");
    });
  });

  it("backfills a missed earlier day from that day's start", async () => {
    const row = await recordExchangeRate({
      currency: "LYD",
      effectiveFrom: "2026-03-04",
      rate: "9",
      per: "main",
    });
    expect(row.effectiveFrom.toISOString()).toBe("2026-03-04T00:00:00.000Z");
  });
});

describe("the one rate on every document", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("a dinar order stores the rate and the row it came from", async () => {
    const rate = await putRate(minutesAgo(5), "7.25");
    const setup = await setupSale();
    const order = await createOrder({
      customerId: setup.customerId,
      currency: "LYD",
      discountPct: "0",
      lines: [line(setup.productId)],
    });

    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(row.rateToMain!.equals(perMain("7.25"))).toBe(true);
    expect(row.rateId).toBe(rate.id);
  });

  it("a dollar order is worth itself, from no row", async () => {
    await putRate(minutesAgo(5), "7.25");
    const setup = await setupSale({ currency: "USD" });
    const order = await createOrder({
      customerId: setup.customerId,
      currency: "USD",
      discountPct: "0",
      lines: [line(setup.productId)],
    });

    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(row.rateToMain!.equals(dec(1))).toBe(true);
    expect(row.rateId).toBeNull();
  });

  it("an invoice carries its order's rate, and a return its invoice's", async () => {
    const rate = await putRate(minutesAgo(5), "7.25");
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup);
    expect(invoice.rateId).toBe(rate.id);

    const [first] = await getInvoiceCreditables(invoice.id);
    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: first!.lineId, quantity: "1" }],
    });
    const row = await prisma.invoice.findUniqueOrThrow({ where: { id: note.id } });
    expect(row.rateToMain!.equals(perMain("7.25"))).toBe(true);
    // A return follows its invoice, not the rate table.
    expect(row.rateId).toBeNull();
  });
});

describe("correcting a rate", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("replaces the wrong number from the same moment, and lookups skip it", async () => {
    const wrong = await putRate(minutesAgo(30), "72.5");
    const result = await correctExchangeRate({ id: wrong.id, rate: "7.25", per: "main", note: "Typo" });

    const fixed = await prisma.currencyRate.findUniqueOrThrow({ where: { id: result.id } });
    expect(fixed.correctsId).toBe(wrong.id);
    expect(fixed.effectiveFrom).toEqual(wrong.effectiveFrom);
    expect((await rateOn("LYD", new Date())).equals(perMain("7.25"))).toBe(true);
    // Both rows stay: the history says what was typed and what replaced it.
    expect(await prisma.currencyRate.findUnique({ where: { id: wrong.id } })).not.toBeNull();
  });

  it("moves drafts, and lists posted money without touching it", async () => {
    const wrong = await putRate(minutesAgo(30), "72.5");
    const usd = await setupSale({ currency: "USD" });
    const { invoice: posted } = await makeValidatedInvoice(usd, undefined, "USD");
    const lyd = await createAccount({ name: "ص", type: "CASH", currency: "LYD", isDefault: false });
    await registerPayment({
      customerId: usd.customerId,
      accountId: lyd.id,
      rate: "72.5",
      allocations: [{ invoiceId: posted.id, amount: "10" }],
    });
    const cash = await prisma.accountTransaction.findFirstOrThrow({ where: { accountId: lyd.id } });
    const { invoice: oldDinarSale } = await makeValidatedInvoice(await setupSale());

    const dollarDraft = await createOrder({
      customerId: usd.customerId,
      currency: "USD",
      discountPct: "0",
      lines: [line(usd.productId, "10")],
    });
    const dinars = await setupSale();
    const draftOrder = await createOrder({
      customerId: dinars.customerId,
      currency: "LYD",
      discountPct: "0",
      lines: [line(dinars.productId, "725")],
    });
    await confirmOrder(draftOrder.id);
    const draftMain = await createInvoiceFromOrder(draftOrder.id);
    expect(draftMain.totalMain!.equals(dec(10))).toBe(true);

    const usage = await getRateUsage(wrong.id);
    const actionOf = (id: string) => usage.find((u) => u.id === id)?.action;
    expect(actionOf(draftMain.id)).toBe("update");
    expect(actionOf(draftOrder.id)).toBe("update");
    expect(actionOf(cash.id)).toBe("locked");
    expect(actionOf(oldDinarSale.id)).toBe("locked");
    // A posted dollar sale owes dollars: no rate decided it.
    expect(actionOf(posted.id)).toBeUndefined();
    expect(actionOf(dollarDraft.id)).toBeUndefined();

    const result = await correctExchangeRate({ id: wrong.id, rate: "7.25", per: "main", note: "Typo" });
    expect(result).toMatchObject({ updated: 2, locked: 2 });

    const draftAfter = await prisma.invoice.findUniqueOrThrow({ where: { id: draftMain.id } });
    expect(draftAfter.rateToMain!.equals(perMain("7.25"))).toBe(true);
    expect(draftAfter.totalMain!.equals(dec(100))).toBe(true);
    expect(draftAfter.rateId).toBe(result.id);
    const orderAfter = await prisma.order.findUniqueOrThrow({ where: { id: draftOrder.id } });
    expect(orderAfter.rateToMain!.equals(perMain("7.25"))).toBe(true);

    expect(await prisma.accountTransaction.findUniqueOrThrow({ where: { id: cash.id } })).toEqual(cash);
    const saleAfter = await prisma.invoice.findUniqueOrThrow({ where: { id: oldDinarSale.id } });
    expect(saleAfter.rateToMain!.equals(perMain("72.5"))).toBe(true);
    expect(saleAfter.totalMain?.equals(oldDinarSale.totalMain!)).toBe(true);
  });

  it("refuses to correct a rate twice, or to the same number", async () => {
    const wrong = await putRate(minutesAgo(30), "72.5");
    await expect(
      correctExchangeRate({ id: wrong.id, rate: "72.5", per: "main", note: "Typo" }),
    ).rejects.toMatchObject({ code: "SAME_RATE" });

    await correctExchangeRate({ id: wrong.id, rate: "7.25", per: "main", note: "Typo" });
    await expect(
      correctExchangeRate({ id: wrong.id, rate: "7.3", per: "main", note: "Again" }),
    ).rejects.toMatchObject({ code: "ALREADY_CORRECTED" });
  });
});

describe("one rate per currency", () => {
  beforeEach(async () => {
    await resetDb();
    await prisma.currencyRate.deleteMany();
    await asSuperAdmin();
  });

  it("reads the same whichever way round it was typed", async () => {
    await recordExchangeRate({ currency: "LYD", rate: "8", per: "main" });
    await recordExchangeRate({ currency: "LYD", rate: "0.125", per: "currency" });
    const lyd = (await getLatestRates()).find((r) => r.currency === "LYD")!;
    expect(lyd.rate?.rateToMain).toBe("0.125");
    expect((await rateOn("LYD", new Date())).equals(perMain("8"))).toBe(true);
    expect(await listExchangeRates()).toHaveLength(2);
  });

  it("refuses a rate for the main currency", async () => {
    await expect(recordExchangeRate({ currency: "USD", rate: "2", per: "main" })).rejects.toBeInstanceOf(MoneyError);
  });
});

describe("what a rate box opens on", () => {
  it("the latest rate across two currencies, and how old it is", () => {
    const rates = {
      USD: { rate: "7", since: "2026-12-20T00:00:00.000Z" },
      AED: { rate: "2", since: "2026-12-01T00:00:00.000Z" },
      LYD: { rate: "1", since: null },
    };
    expect(crossRate(rates, "USD", "LYD")).toMatchObject({ rate: "7", since: "2026-12-20T00:00:00.000Z" });
    // As old as the older of the two.
    expect(crossRate(rates, "USD", "AED")).toMatchObject({ rate: "3.5", since: "2026-12-01T00:00:00.000Z" });
    // Unknown is unknown, never 1.
    expect(crossRate({ ...rates, AED: null }, "USD", "AED")).toBeNull();
  });
});
