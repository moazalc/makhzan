import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { rateMoment, rateOn } from "@/lib/fx";
import { businessIsoDay } from "@/lib/reports/period";
import {
  confirmOrder,
  createCreditNote,
  createInvoiceFromOrder,
  createOrder,
  getInvoiceCreditables,
} from "@/modules/invoices/service";
import {
  correctExchangeRate,
  getLatestRates,
  getRateUsage,
  recordExchangeRate,
} from "@/modules/money/service";

// ---------------------------------------------------------------------------
// Rates by the moment, the dollar rate on every document, and corrections.
//
// The street rate can move within a day, so a rate takes effect from a moment
// and a day can hold several. A typo is not fixed by a newer rate (that would
// say the market moved) but by a CORRECTION, which replaces the wrong row from
// the same moment and moves the documents that froze it — where they still can
// move. What decided an amount owed stays as issued.
// ---------------------------------------------------------------------------

const at = (iso: string) => new Date(iso);
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

function putRate(currency: "USD" | "AED", effectiveFrom: Date, rateToBase: string) {
  return prisma.exchangeRate.create({
    data: { currency, effectiveFrom, rateToBase: dec(rateToBase) },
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
    await prisma.exchangeRate.deleteMany();
    await asSuperAdmin();
  });

  it("a backdated day reads the last rate that day ended on", async () => {
    await putRate("USD", at("2026-07-20T08:00:00.000Z"), "9");
    await putRate("USD", at("2026-07-20T14:00:00.000Z"), "9.4");
    await putRate("USD", at("2026-07-21T08:00:00.000Z"), "9.8");

    expect((await rateOn("USD", at("2026-07-20T00:00:00.000Z"))).equals(dec("9.4"))).toBe(true);
  });

  it("today reads the rate in force right now", async () => {
    await putRate("USD", minutesAgo(120), "9");
    await putRate("USD", minutesAgo(10), "9.4");
    const today = new Date(new Date().toISOString().slice(0, 10));

    expect((await rateOn("USD", today)).equals(dec("9.4"))).toBe(true);
  });

  it("records a second rate on the same day instead of refusing it", async () => {
    // Today in the business timezone — what the form's date picker sends.
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Tripoli" }).format(new Date());
    await recordExchangeRate({ currency: "USD", effectiveFrom: day, rateToBase: "9" });
    await recordExchangeRate({ currency: "USD", effectiveFrom: day, rateToBase: "9.2" });

    expect(await prisma.exchangeRate.count({ where: { currency: "USD" } })).toBe(2);
    expect((await rateOn("USD", new Date())).equals(dec("9.2"))).toBe(true);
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

      const yesterday = await recordExchangeRate({ currency: "USD", effectiveFrom: "2026-11-29", rateToBase: "9" });
      expect(yesterday.effectiveFrom.toISOString()).toBe("2026-11-29T00:00:00.000Z");

      const today = await recordExchangeRate({ currency: "USD", effectiveFrom: "2026-11-30", rateToBase: "9.1" });
      expect(today.effectiveFrom.toISOString()).toBe("2026-11-29T23:00:00.000Z");
    });
  });

  it("backfills a missed earlier day from that day's start", async () => {
    const row = await recordExchangeRate({
      currency: "USD",
      effectiveFrom: "2026-03-04",
      rateToBase: "9",
    });
    expect(row.effectiveFrom.toISOString()).toBe("2026-03-04T00:00:00.000Z");
  });
});

describe("the dollar rate on every document", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("an LYD order stores the dollar rate and the row it came from", async () => {
    const usd = await putRate("USD", minutesAgo(5), "7.25");
    const setup = await setupSale();
    const order = await createOrder({
      customerId: setup.customerId,
      currency: "LYD",
      discountPct: "0",
      lines: [line(setup.productId)],
    });

    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(row.exchangeRate.equals(dec(1))).toBe(true);
    expect(row.rateId).toBeNull();
    expect(row.usdRate?.equals(dec("7.25"))).toBe(true);
    expect(row.usdRateId).toBe(usd.id);
  });

  it("a USD order's own rate is its dollar rate", async () => {
    const usd = await putRate("USD", minutesAgo(5), "7.25");
    const setup = await setupSale({ currency: "USD" });
    const order = await createOrder({
      customerId: setup.customerId,
      currency: "USD",
      discountPct: "0",
      // The form sends the prefilled rate back: still the table's number.
      exchangeRate: "7.25",
      lines: [line(setup.productId)],
    });

    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(row.rateId).toBe(usd.id);
    expect(row.usdRateId).toBe(usd.id);
    expect(row.usdRate?.equals(dec("7.25"))).toBe(true);
  });

  it("a hand-typed rate links to nothing", async () => {
    await putRate("USD", minutesAgo(5), "7.25");
    const setup = await setupSale({ currency: "USD" });
    const order = await createOrder({
      customerId: setup.customerId,
      currency: "USD",
      discountPct: "0",
      exchangeRate: "7.1",
      lines: [line(setup.productId)],
    });

    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(row.exchangeRate.equals(dec("7.1"))).toBe(true);
    expect(row.rateId).toBeNull();
    expect(row.usdRateId).toBeNull();
  });

  it("an invoice carries its order's rates, and a return its invoice's dollar rate", async () => {
    const usd = await putRate("USD", minutesAgo(5), "7.25");
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup);
    expect(invoice.usdRateId).toBe(usd.id);

    const [first] = await getInvoiceCreditables(invoice.id);
    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: first!.lineId, quantity: "1" }],
    });
    const row = await prisma.invoice.findUniqueOrThrow({ where: { id: note.id } });
    expect(row.usdRate?.equals(dec("7.25"))).toBe(true);
    // A return follows its invoice, not the rate table.
    expect(row.usdRateId).toBeNull();
  });
});

describe("correcting a rate", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("replaces the wrong number from the same moment, and lookups skip it", async () => {
    const wrong = await putRate("USD", minutesAgo(30), "72.5");
    const result = await correctExchangeRate({ id: wrong.id, rateToBase: "7.25", note: "Typo" });

    const fixed = await prisma.exchangeRate.findUniqueOrThrow({ where: { id: result.id } });
    expect(fixed.correctsId).toBe(wrong.id);
    expect(fixed.effectiveFrom).toEqual(wrong.effectiveFrom);
    expect((await rateOn("USD", new Date())).equals(dec("7.25"))).toBe(true);
    // Both rows stay: the history says what was typed and what replaced it.
    expect(await prisma.exchangeRate.findUnique({ where: { id: wrong.id } })).not.toBeNull();
  });

  it("moves drafts, fixes the dollar rate on posted LYD sales, and leaves posted USD sales alone", async () => {
    const wrong = await putRate("USD", minutesAgo(30), "72.5");

    const lyd = await setupSale();
    const { invoice: postedLyd } = await makeValidatedInvoice(lyd);

    const usd = await setupSale({ currency: "USD" });
    const { invoice: postedUsd } = await makeValidatedInvoice(usd, undefined, "USD");

    const draftOrder = await createOrder({
      customerId: usd.customerId,
      currency: "USD",
      discountPct: "0",
      lines: [line(usd.productId, "10")],
    });
    await confirmOrder(draftOrder.id);
    const draftUsd = await createInvoiceFromOrder(draftOrder.id);
    expect(draftUsd.totalBase.equals(dec("725"))).toBe(true);

    const usage = await getRateUsage(wrong.id);
    const actionOf = (id: string) => usage.find((u) => u.id === id)?.action;
    expect(actionOf(postedLyd.id)).toBe("measure");
    expect(actionOf(postedUsd.id)).toBe("locked");
    expect(actionOf(draftUsd.id)).toBe("update");
    expect(actionOf(draftOrder.id)).toBe("update");

    const result = await correctExchangeRate({ id: wrong.id, rateToBase: "7.25", note: "Typo" });

    const lydAfter = await prisma.invoice.findUniqueOrThrow({ where: { id: postedLyd.id } });
    expect(lydAfter.usdRate?.equals(dec("7.25"))).toBe(true);
    expect(lydAfter.usdRateId).toBe(result.id);
    // What the customer owes never moved.
    expect(lydAfter.totalBase.equals(postedLyd.totalBase)).toBe(true);

    const usdAfter = await prisma.invoice.findUniqueOrThrow({ where: { id: postedUsd.id } });
    expect(usdAfter.exchangeRate.equals(dec("72.5"))).toBe(true);
    expect(usdAfter.rateId).toBe(wrong.id);

    const draftAfter = await prisma.invoice.findUniqueOrThrow({ where: { id: draftUsd.id } });
    expect(draftAfter.exchangeRate.equals(dec("7.25"))).toBe(true);
    expect(draftAfter.totalBase.equals(dec("72.5"))).toBe(true);
    expect(draftAfter.rateId).toBe(result.id);

    const orderAfter = await prisma.order.findUniqueOrThrow({ where: { id: draftOrder.id } });
    expect(orderAfter.exchangeRate.equals(dec("7.25"))).toBe(true);

    // Each posted sale counts twice: the invoice and the order it came from.
    expect(result).toMatchObject({ updated: 2, measured: 2, locked: 2 });
  });

  it("refuses to correct a rate twice, or to the same number", async () => {
    const wrong = await putRate("USD", minutesAgo(30), "72.5");
    await expect(
      correctExchangeRate({ id: wrong.id, rateToBase: "72.5", note: "Typo" }),
    ).rejects.toMatchObject({ code: "SAME_RATE" });

    await correctExchangeRate({ id: wrong.id, rateToBase: "7.25", note: "Typo" });
    await expect(
      correctExchangeRate({ id: wrong.id, rateToBase: "7.3", note: "Again" }),
    ).rejects.toMatchObject({ code: "ALREADY_CORRECTED" });
  });
});

describe("two rates: cash and bank", () => {
  beforeEach(async () => {
    await resetDb();
    await prisma.exchangeRate.deleteMany();
    await asSuperAdmin();
  });

  it("a correction keeps the type of the row it replaces", async () => {
    const wrong = await prisma.exchangeRate.create({
      data: { currency: "USD", type: "BANK", effectiveFrom: minutesAgo(30), rateToBase: dec("80") },
    });
    const result = await correctExchangeRate({ id: wrong.id, rateToBase: "8", note: "Typo" });
    const fixed = await prisma.exchangeRate.findUniqueOrThrow({ where: { id: result.id } });
    expect(fixed.type).toBe("BANK");
  });

  it("the rates page's current rate is the cash rate, not a newer bank rate", async () => {
    await putRate("USD", minutesAgo(60), "7");
    await prisma.exchangeRate.create({
      data: { currency: "USD", type: "BANK", effectiveFrom: minutesAgo(10), rateToBase: dec("7.5") },
    });
    const usd = (await getLatestRates()).find((r) => r.currency === "USD")!;
    expect(usd.rate?.rateToBase).toBe("7");
  });

  it("a recorded rate is a cash rate", async () => {
    const row = await recordExchangeRate({ currency: "USD", rateToBase: "7" });
    expect(row.type).toBe("CASH");
  });
});
