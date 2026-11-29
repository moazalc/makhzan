import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { correctExchangeRate } from "@/modules/money/service";
import { missingDailyRates, recordDailyRates } from "@/modules/money/daily";

const DAY = 24 * 60 * 60 * 1000;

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
    const yesterday = new Date(Date.now() - 2 * DAY);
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

  it("only settings:manage may record", async () => {
    await asUser([]);
    await expect(recordDailyRates({ cash: "7", bank: "7.5" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});
