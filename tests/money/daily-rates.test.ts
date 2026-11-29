import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { dailyRatesSchema } from "@/modules/money/schema";
import { businessDayStart } from "@/lib/reports/period";
import { correctExchangeRate } from "@/modules/money/service";
import { latestDailyRates, missingDailyRates, recordDailyRates } from "@/modules/money/daily";

describe("the daily rate prompt", () => {
  beforeEach(async () => {
    await resetDb();
    await prisma.exchangeRate.deleteMany();
    await asSuperAdmin();
  });

  it("both missing on a fresh day", async () => {
    expect(await missingDailyRates()).toEqual({ cash: true, bank: true });
  });

  it("yesterday's rates do not count", async () => {
    // Just before today's business-day start: the previous evening.
    const yesterday = new Date(businessDayStart(new Date(), "Africa/Tripoli").getTime() - 30 * 60 * 1000);
    for (const type of ["CASH", "BANK"] as const) {
      await prisma.exchangeRate.create({
        data: { currency: "USD", type, effectiveFrom: yesterday, rateToBase: "7" },
      });
    }
    expect(await missingDailyRates()).toEqual({ cash: true, bank: true });
  });

  it("entering both clears the prompt", async () => {
    await recordDailyRates({ cash: "7", bank: "7.5" });
    expect(await missingDailyRates()).toEqual({ cash: false, bank: false });
    const rows = await prisma.exchangeRate.findMany({ orderBy: { type: "asc" } });
    expect(rows.map((r) => r.type).sort()).toEqual(["BANK", "CASH"]);
  });

  it("entering one leaves the other asked for", async () => {
    await recordDailyRates({ cash: "7" });
    expect(await missingDailyRates()).toEqual({ cash: false, bank: true });
    await expect(recordDailyRates({})).rejects.toMatchObject({ code: "REQUIRED" });
  });

  it("a corrected rate still counts as entered", async () => {
    await recordDailyRates({ cash: "7", bank: "7.5" });
    const cash = await prisma.exchangeRate.findFirstOrThrow({ where: { type: "CASH" } });
    await correctExchangeRate({ id: cash.id, rateToBase: "7.1", note: "typo" });
    expect((await missingDailyRates()).cash).toBe(false);
  });

  it("hands the dialog the latest rate of each type, for the deviation hint", async () => {
    expect(await latestDailyRates()).toEqual({ cash: null, bank: null });
    // Yesterday's are the latest on file this morning.
    const yesterday = new Date(businessDayStart(new Date(), "Africa/Tripoli").getTime() - 30 * 60 * 1000);
    await prisma.exchangeRate.create({ data: { currency: "USD", type: "CASH", effectiveFrom: yesterday, rateToBase: "7" } });
    await prisma.exchangeRate.create({ data: { currency: "USD", type: "BANK", effectiveFrom: yesterday, rateToBase: "7.5" } });
    expect(await latestDailyRates()).toEqual({ cash: "7", bank: "7.5" });
  });

  it("a blank submit errors on _form, which the dialog always shows", () => {
    const r = dailyRatesSchema.safeParse({ cash: "", bank: "" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].path).toEqual(["_form"]);
  });

  it("only settings:manage may record", async () => {
    await asUser([]);
    await expect(recordDailyRates({ cash: "7", bank: "7.5" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});
