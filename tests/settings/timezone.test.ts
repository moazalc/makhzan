import { beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { settingsFormToRaw, settingsInputSchema } from "@/modules/settings/schema";
import { DEFAULT_SETTINGS, getSettings, updateSettings } from "@/modules/settings/service";

// ---------------------------------------------------------------------------
// AppSettings.timezone — the business's clock, not the container's.
//
// Every period boundary in the reports module is computed in this zone. Without
// it, "this month" is decided by whatever TZ the process happens to have, and
// moving the deployment (or running a report from a laptop in another country)
// silently reclassifies every sale near a month boundary. That is the kind of
// bug nobody reports, because both answers look plausible.
//
// It lives in settings rather than in an env var for the same reason
// fiscalYearStartMonth does: it is business policy, it belongs to the books,
// and an owner should be able to see what it is.
// ---------------------------------------------------------------------------

function form(over: Record<string, string> = {}) {
  const fd = new FormData();
  const base: Record<string, string> = {
    fiscalYearStartMonth: "1",
    timezone: "Africa/Tripoli",
    weekStartDay: "0",
    statementLayout: "COMBINED",
    defaultTaxRate: "0",
    defaultBulkMarginPct: "0",
    defaultRetailMarginPct: "0",
    invoiceFooterAr: "",
    invoiceFooterEn: "",
    showTaxColumn: "on",
    documentPaperSize: "A4",
    allowNegativeStock: "on",
    allowOverdraft: "on",
    lowStockAlertEnabled: "on",
    overdueInvoiceAlertDays: "1",
    defaultPaymentTermsDays: "30",
    loanDueAlertDays: "1",
    defaultLocale: "en",
    defaultTheme: "light",
    defaultCalendar: "gregorian",
    documentCalendar: "gregorian",
    auditRetentionMonths: "24",
  };
  for (const [k, v] of Object.entries({ ...base, ...over })) fd.set(k, v);
  return fd;
}

const parse = (fd: FormData) => settingsInputSchema.safeParse(settingsFormToRaw(fd));

describe("AppSettings.timezone — validation", () => {
  it("accepts a real IANA zone", () => {
    expect(parse(form({ timezone: "Africa/Tripoli" })).success).toBe(true);
    expect(parse(form({ timezone: "Europe/Istanbul" })).success).toBe(true);
  });

  it("rejects a zone the runtime does not know", () => {
    // An unknown zone is not a cosmetic error: Intl throws on it, so every
    // report would 500 rather than showing a slightly wrong month.
    const result = parse(form({ timezone: "Mars/Olympus_Mons" }));
    expect(result.success).toBe(false);
  });

  it("rejects a UTC offset written as a zone", () => {
    // "+02:00" is not a zone — it has no DST rules and no history, so it would
    // quietly give wrong boundaries for any business that ever changes clocks.
    expect(parse(form({ timezone: "+02:00" })).success).toBe(false);
    expect(parse(form({ timezone: "" })).success).toBe(false);
  });
});

describe("AppSettings.timezone — persistence", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("defaults to Africa/Tripoli when settings have never been saved", async () => {
    expect(DEFAULT_SETTINGS.timezone).toBe("Africa/Tripoli");
    const settings = await getSettings();
    expect(settings.timezone).toBe("Africa/Tripoli");
  });

  it("round-trips a saved zone", async () => {
    const parsed = parse(form({ timezone: "Europe/Istanbul" }));
    expect(parsed.success).toBe(true);
    await updateSettings(parsed.data!);

    const settings = await getSettings();
    expect(settings.timezone).toBe("Europe/Istanbul");
  });

  it("is usable by Intl exactly as stored", async () => {
    // The contract the reports module depends on: whatever comes out of
    // getSettings() can be handed straight to Intl without a translation step.
    const settings = await getSettings();
    expect(() =>
      new Intl.DateTimeFormat("en-GB", { timeZone: settings.timezone }).format(new Date()),
    ).not.toThrow();
  });
});
