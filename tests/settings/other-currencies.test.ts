import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeBankAccount, makeThirdParty } from "../helpers/fixtures";
import { postPartyOpeningBalance } from "@/modules/banking/manual";
import { getCurrencies } from "@/lib/fx";
import { visibleModules } from "@/lib/navigation";
import { settingsFormToRaw, settingsInputSchema } from "@/modules/settings/schema";
import { DEFAULT_SETTINGS, updateSettings } from "@/modules/settings/service";

// The currencies a company takes beside its main one.

/** The preferences form as it stands, with these boxes ticked (null: a form that does not show them). */
function form(currencies: string[] | null) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (k === "otherCurrencies" || v === null || v === false) continue;
    fd.set(k, v === true ? "on" : String(v));
  }
  if (currencies) {
    fd.set("currenciesShown", "1");
    for (const c of currencies) fd.append("otherCurrencies", c);
  }
  return settingsInputSchema.parse(settingsFormToRaw(fd));
}

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("other currencies", () => {
  it("are what is ticked, the main one always first", async () => {
    await updateSettings(form(["AED", "LYD"]));
    expect(await getCurrencies()).toEqual(["USD", "AED", "LYD"]);
    await updateSettings(form([]));
    expect(await getCurrencies()).toEqual(["USD"]);
  });

  it("stay as they are when the form does not show them", async () => {
    await updateSettings(form(["AED"]));
    await updateSettings(form(null));
    expect(await getCurrencies()).toEqual(["USD", "AED"]);
  });

  it("cannot be turned off while an account holds some", async () => {
    await makeBankAccount({ currency: "LYD", balance: "10" });
    await expect(updateSettings(form([]))).rejects.toThrow("CURRENCY_IN_USE");
    await prisma.bankAccount.updateMany({ data: { balance: 0 } });
    await updateSettings(form([]));
    expect(await getCurrencies()).toEqual(["USD"]);
  });

  it("cannot be turned off while somebody owes some", async () => {
    const p = await makeThirdParty();
    await postPartyOpeningBalance({ counterpartyId: p.id, currency: "LYD", direction: "RECEIVABLE", amount: "5" });
    await expect(updateSettings(form([]))).rejects.toThrow("CURRENCY_IN_USE");
  });

  it("without any, the exchange rates page leaves the menu", () => {
    const hrefs = (many: boolean) => visibleModules(() => true, many).flatMap((m) => m.pages.map((p) => p.href));
    expect(hrefs(true)).toContain("/settings/exchange-rates");
    expect(hrefs(false)).not.toContain("/settings/exchange-rates");
  });
});
