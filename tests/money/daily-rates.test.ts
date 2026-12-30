import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { perMain } from "../helpers/rates";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { businessDayStart } from "@/lib/reports/period";
import { createAccount } from "@/modules/banking/service";
import { dailyRatesFormToRaw, dailyRatesSchema } from "@/modules/money/schema";
import { correctExchangeRate } from "@/modules/money/service";
import { missingDailyRates, recordDailyRates } from "@/modules/money/daily";

const lyd = (type: "CASH" | "BANK", rate: string) => ({ currency: "LYD" as const, type, rate, per: "main" as const });
const asked = async () => (await missingDailyRates()).map((m) => `${m.currency} ${m.type}`);

describe("the daily rate prompt", () => {
  beforeEach(async () => {
    await resetDb();
    await prisma.currencyRate.deleteMany();
    await asSuperAdmin();
    await createAccount({ name: "الصندوق", type: "CASH", currency: "LYD", isDefault: false });
    await createAccount({ name: "Dollars", type: "CASH", currency: "USD", isDefault: false });
  });

  it("asks for cash and bank in the currencies money is held in, never the main one", async () => {
    expect(await asked()).toEqual(["LYD CASH", "LYD BANK"]);
  });

  it("asks nothing when only the main currency is held", async () => {
    await prisma.bankAccount.updateMany({ where: { currency: "LYD" }, data: { status: "ARCHIVED" } });
    expect(await asked()).toEqual([]);
  });

  it("yesterday's rate does not count, but fills the box", async () => {
    // Just before today's business day starts: the previous evening.
    const yesterday = new Date(businessDayStart(new Date(), "Africa/Tripoli").getTime() - 30 * 60_000);
    await prisma.currencyRate.create({
      data: { currency: "LYD", type: "CASH", effectiveFrom: yesterday, rateToMain: perMain("11.6") },
    });
    const [cash, bank] = await missingDailyRates();
    expect(1 / Number(cash.last)).toBeCloseTo(11.6, 6);
    expect(bank).toEqual({ currency: "LYD", type: "BANK", last: null });
  });

  it("entering both clears it; entering one leaves the other", async () => {
    await recordDailyRates([lyd("CASH", "11.6")]);
    expect(await asked()).toEqual(["LYD BANK"]);
    await recordDailyRates([lyd("BANK", "7.4")]);
    expect(await asked()).toEqual([]);
  });

  it("a corrected rate still counts as entered", async () => {
    const [cash] = await recordDailyRates([lyd("CASH", "116"), lyd("BANK", "7.4")]);
    await correctExchangeRate({ id: cash.id, rate: "11.6", per: "main", note: "typo" });
    expect(await asked()).toEqual([]);
  });

  it("reads the form's boxes in order and skips the empty ones", () => {
    const form = new FormData();
    for (const [type, rate] of [["CASH", ""], ["BANK", " 7.4 "]]) {
      form.append("rate", rate);
      form.append("currency", "LYD");
      form.append("type", type);
      form.append("per", "main");
    }
    expect(dailyRatesFormToRaw(form)).toEqual([lyd("BANK", "7.4")]);
    expect(dailyRatesSchema.safeParse([]).error?.issues[0].message).toBe("REQUIRED");
  });

  it("only settings:manage may record", async () => {
    await asUser([]);
    await expect(recordDailyRates([lyd("CASH", "7")])).rejects.toBeInstanceOf(ForbiddenError);
  });
});
