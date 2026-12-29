import { beforeEach, describe, expect, it, vi } from "vitest";
import { finishSetup, prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { makeBankAccount, makeProduct, makeThirdParty } from "../helpers/fixtures";
import { getCurrencies, rateOn } from "@/lib/fx";
import { postPartyOpeningBalance } from "@/modules/banking/manual";
import { getOrganizationName } from "@/modules/organization/service";
import { settingsFormToRaw, settingsInputSchema } from "@/modules/settings/schema";
import { DEFAULT_SETTINGS, getSettings, updateSettings } from "@/modules/settings/service";
import { isMainCurrencyLocked } from "@/modules/settings/main-currency";
import { setupInputSchema, type SetupRaw } from "@/modules/setup/schema";
import { completeSetup, refuseBeforeSetup } from "@/modules/setup/service";

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined }),
}));

// First-run setup and the main currency's lock (main currency design, stage 5).

const raw = (over: Partial<SetupRaw> = {}): SetupRaw => ({
  name: "Acme",
  nameAr: "أكمي",
  timezone: "Africa/Cairo",
  weekStartDay: "6",
  calendar: "gregorian",
  mainCurrency: "EUR",
  others: [
    { currency: "LYD", rate: "7.5", per: "main" },
    { currency: "GBP", rate: "1.2", per: "currency" },
  ],
  ...over,
});
const setup = (over?: Partial<SetupRaw>) => completeSetup(setupInputSchema.parse(raw(over)));

const preferences = (mainCurrency: string) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (k === "otherCurrencies" || v === null || v === false) continue;
    fd.set(k, v === true ? "on" : String(v));
  }
  fd.set("mainCurrency", mainCurrency);
  return settingsInputSchema.parse(settingsFormToRaw(fd));
};

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("first-run setup", () => {
  it("is asked of a new company, and saves everything at once", async () => {
    expect((await getSettings()).setupComplete).toBe(false);
    await setup();
    const s = await getSettings();
    expect(s).toMatchObject({ setupComplete: true, mainCurrency: "EUR", timezone: "Africa/Cairo", weekStartDay: 6 });
    expect(await getCurrencies()).toEqual(["EUR", "LYD", "GBP"]);
    expect(await getOrganizationName()).toEqual({ name: "Acme", nameAr: "أكمي" });
    // Typed as "7.5 LYD to one EUR" and "1 GBP is 1.2 EUR".
    expect((await rateOn("LYD", new Date())).toString()).toBe("0.133333333333333");
    expect((await rateOn("GBP", new Date())).toString()).toBe("1.2");
    // The dollar rates that were on file are gone with the dollar.
    expect(await prisma.currencyRate.count()).toBe(2);
  });

  it("keeps the books from the first day", async () => {
    await setup();
    const { journalMode } = await prisma.appSettings.findUniqueOrThrow({ where: { id: "app" } });
    expect(journalMode).toBe("SHADOW");
    expect(await prisma.ledgerAccount.count({ where: { systemKey: "realisedFx" } })).toBe(1);
  });

  it("takes a bank rate beside the cash one, when there is one", async () => {
    await setup({ others: [{ currency: "LYD", rate: "7", per: "main", bankRate: "8" }] });
    const rates = await prisma.currencyRate.findMany({ orderBy: { type: "asc" }, select: { type: true, rateToMain: true } });
    expect(rates.map((r) => [r.type, r.rateToMain.toString()])).toEqual([["CASH", "0.142857142857143"], ["BANK", "0.125"]]);
    // Whatever names no rate uses cash.
    expect((await rateOn("LYD", new Date())).toString()).toBe("0.142857142857143");
  });

  it("happens once, even when two people finish together", async () => {
    const results = await Promise.allSettled([setup(), setup({ mainCurrency: "USD", others: [] })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await expect(setup()).rejects.toThrow("ALREADY_DONE");
  });

  it("is only for someone who may manage the settings", async () => {
    await asUser(["settings:read"]);
    await expect(setup()).rejects.toThrow("Forbidden");
    expect((await getSettings()).setupComplete).toBe(false);
  });

  it("refuses another main currency when money is already recorded, and saves nothing", async () => {
    await makeProduct({ costPriceMain: "10" });
    await expect(setup()).rejects.toThrow("MAIN_CURRENCY_LOCKED");
    expect((await getSettings()).setupComplete).toBe(false);
    expect(await prisma.organization.count()).toBe(0);
    await setup({ mainCurrency: "USD", others: [] });
    expect((await getSettings()).setupComplete).toBe(true);
  });

  it("wants a name, a currency, and a real rate for each other one", () => {
    const bad = (over: object) => setupInputSchema.safeParse({ ...raw(), ...over }).error?.issues[0].message;
    expect(bad({ name: " " })).toBe("REQUIRED");
    expect(bad({ mainCurrency: "" })).toBe("REQUIRED");
    expect(bad({ others: [{ currency: "LYD", rate: "", per: "main" }] })).toBe("REQUIRED");
    expect(bad({ others: [{ currency: "LYD", rate: "0", per: "main" }] })).toBe("OUT_OF_RANGE");
    expect(bad({ others: [{ currency: "EUR", rate: "1", per: "main" }] })).toBe("DUPLICATE_CURRENCY");
    expect(bad({})).toBeUndefined();
  });

  it("holds back the routes that carry business data until it is done", async () => {
    expect((await refuseBeforeSetup())?.status).toBe(409);
    await finishSetup();
    expect(await refuseBeforeSetup()).toBeNull();
  });
});

describe("the main currency", () => {
  it("can change in Preferences until money is recorded", async () => {
    await finishSetup();
    await makeBankAccount({ currency: "USD" });
    await makeProduct({ costPriceMain: null, sellPrice: null, retailPrice: null });
    expect(await isMainCurrencyLocked()).toBe(false);
    await updateSettings(preferences("LYD"));
    // It was the other currency; it cannot be both.
    expect(await getCurrencies()).toEqual(["LYD"]);
    expect(await prisma.currencyRate.count()).toBe(0);
  });

  it("is locked by the first money, and the rest of the form still saves", async () => {
    await finishSetup();
    const party = await makeThirdParty();
    await postPartyOpeningBalance({ counterpartyId: party.id, currency: "USD", direction: "RECEIVABLE", amount: "5" });
    expect(await isMainCurrencyLocked()).toBe(true);
    await expect(updateSettings(preferences("LYD"))).rejects.toThrow("MAIN_CURRENCY_LOCKED");
    await updateSettings({ ...preferences("USD"), weekStartDay: 3 });
    expect(await getSettings()).toMatchObject({ mainCurrency: "USD", weekStartDay: 3 });
  });
});
