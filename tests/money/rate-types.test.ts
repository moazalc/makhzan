import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { rateRowOn, todaysBankRate } from "@/lib/fx";
import { businessDayStart } from "@/lib/reports/period";
import {
  getLatestRates,
  listExchangeRates,
  MoneyError,
  recordExchangeRate,
} from "@/modules/money/service";
import { exchangeRateInputSchema } from "@/modules/money/schema";

// Two dollar rates live side by side: the cash rate (the street) and the bank
// rate (مصرف). Only USD has a bank rate, and measurement never reads it.

describe("rate types", () => {
  beforeEach(async () => {
    await resetDb();
    await prisma.exchangeRate.deleteMany();
    await asSuperAdmin();
  });

  it("defaults the input type to CASH", () => {
    const parsed = exchangeRateInputSchema.parse({
      currency: "USD",
      rateToBase: "7",
    });
    expect(parsed.type).toBe("CASH");
  });

  it("records a bank rate for USD", async () => {
    await recordExchangeRate({ currency: "USD", rateToBase: "7" });
    const bank = await recordExchangeRate({
      currency: "USD",
      type: "BANK",
      rateToBase: "7.5",
    });
    expect(bank.type).toBe("BANK");
    const cash = await rateRowOn("USD", new Date());
    expect(cash?.rate.toString()).toBe("7");
  });

  it("refuses a bank rate for AED", async () => {
    await expect(
      recordExchangeRate({ currency: "AED", type: "BANK", rateToBase: "2" }),
    ).rejects.toMatchObject({ code: "BANK_RATE_USD_ONLY" });
    await expect(
      recordExchangeRate({ currency: "AED", type: "BANK", rateToBase: "2" }),
    ).rejects.toBeInstanceOf(MoneyError);
  });

  it("latest rates show cash and bank side by side", async () => {
    await recordExchangeRate({ currency: "USD", rateToBase: "7" });
    await recordExchangeRate({
      currency: "USD",
      type: "BANK",
      rateToBase: "7.5",
    });
    await recordExchangeRate({ currency: "AED", rateToBase: "2" });
    const latest = await getLatestRates();
    const usd = latest.find((r) => r.currency === "USD");
    const aed = latest.find((r) => r.currency === "AED");
    expect(usd?.rate?.rateToBase).toBe("7");
    expect(usd?.bank?.rateToBase).toBe("7.5");
    expect(aed?.bank).toBeNull();
  });

  it("history rows carry their type", async () => {
    await recordExchangeRate({ currency: "USD", rateToBase: "7" });
    await recordExchangeRate({
      currency: "USD",
      type: "BANK",
      rateToBase: "7.5",
    });
    const rows = await listExchangeRates();
    expect(rows.map((r) => r.type).sort()).toEqual(["BANK", "CASH"]);
  });

  it("today's bank rate", async () => {
    expect(await todaysBankRate()).toBeNull();

    // `now` is pinned inside the business day so the test does not depend on
    // the hour it runs at.
    const start = businessDayStart(new Date(), "Africa/Tripoli");
    const now = new Date(start.getTime() + 5 * 3_600_000);
    await prisma.exchangeRate.deleteMany();
    await prisma.exchangeRate.create({
      data: {
        currency: "USD",
        type: "BANK",
        effectiveFrom: new Date(start.getTime() + 4 * 3_600_000),
        rateToBase: dec("7.5"),
      },
    });
    expect((await todaysBankRate(prisma, now))?.toString()).toBe("7.5");

    // Yesterday's rate is not today's.
    await prisma.exchangeRate.deleteMany();
    await prisma.exchangeRate.create({
      data: {
        currency: "USD",
        type: "BANK",
        effectiveFrom: new Date(start.getTime() - 23 * 3_600_000),
        rateToBase: dec("7.4"),
      },
    });
    expect(await todaysBankRate(prisma, new Date(start.getTime() + 60_000))).toBeNull();
  });
});

describe("businessDayStart", () => {
  it("uses the business timezone", () => {
    expect(businessDayStart(new Date("2026-11-28T23:30:00Z"), "Africa/Tripoli")).toEqual(
      new Date("2026-11-28T22:00:00Z"),
    );
  });
});
