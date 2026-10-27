import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asAnonymous } from "../helpers/auth";
import { preferredLocale, preferredTheme } from "@/lib/preferences";
import { getMyPreferences, updateMyPreferences } from "@/modules/profile/profile-service";
import { preferencesSchema } from "@/modules/profile/profile-schema";

// ---------------------------------------------------------------------------
// Per-user preferences (spec §4.4). The behaviour that matters is the FALLBACK
// CHAIN below the cookie: UserPreference → AppSettings → hardcoded default.
// Before Phase 2 there was nothing under the cookie at all, so a new device
// silently reverted to English for an Arabic-speaking user.
//
// The cookie layer itself isn't exercised here — it needs a request — but it is
// a plain `if (isLocale(cookie)) return cookie` above these calls.
// ---------------------------------------------------------------------------

describe("preference resolution", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("falls back to the hardcoded default when nothing is configured", async () => {
    await asAnonymous();
    expect(await preferredLocale()).toBe("en");
    expect(await preferredTheme()).toBe("light");
  });

  it("prefers AppSettings over the hardcoded default", async () => {
    await asAnonymous();
    await prisma.appSettings.create({
      data: { id: "app", defaultLocale: "ar", defaultTheme: "dark" },
    });

    expect(await preferredLocale()).toBe("ar");
    expect(await preferredTheme()).toBe("dark");
  });

  it("prefers the user's own preference over AppSettings", async () => {
    const user = await asSuperAdmin();
    await prisma.appSettings.create({
      data: { id: "app", defaultLocale: "ar", defaultTheme: "dark" },
    });
    await prisma.userPreference.create({
      data: { userId: user.id, locale: "en", theme: "light" },
    });

    expect(await preferredLocale()).toBe("en");
    expect(await preferredTheme()).toBe("light");
  });

  it("treats a null preference field as 'inherit', not as a value", async () => {
    const user = await asSuperAdmin();
    await prisma.appSettings.create({ data: { id: "app", defaultLocale: "ar" } });
    // Theme chosen, language deliberately left to the organization.
    await prisma.userPreference.create({
      data: { userId: user.id, locale: null, theme: "dark" },
    });

    expect(await preferredLocale()).toBe("ar");
    expect(await preferredTheme()).toBe("dark");
  });

  it("ignores a stored value that is no longer a valid locale", async () => {
    const user = await asSuperAdmin();
    await prisma.userPreference.create({ data: { userId: user.id, locale: "klingon" } });

    expect(await preferredLocale()).toBe("en");
  });
});

describe("my preferences", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("reports all-null before anything is saved", async () => {
    await expect(getMyPreferences()).resolves.toEqual({
      locale: null,
      theme: null,
      calendar: null,
      pageSize: null,
      defaultWarehouseId: null,
      defaultBankAccountId: null,
    });
  });

  it("round-trips a save, and clearing a field restores 'inherit'", async () => {
    const saved = {
      locale: "ar" as const,
      theme: "dark" as const,
      calendar: "hijri" as const,
      pageSize: 50,
      defaultWarehouseId: null,
      defaultBankAccountId: null,
    };
    await updateMyPreferences(saved);
    await expect(getMyPreferences()).resolves.toEqual(saved);

    await updateMyPreferences({ ...saved, locale: null, pageSize: null });
    await expect(getMyPreferences()).resolves.toMatchObject({
      locale: null,
      pageSize: null,
      theme: "dark",
    });
  });
});

// --- Schema ----------------------------------------------------------------

describe("preferencesSchema — calendar", () => {
  const raw = (calendar: string) => ({
    locale: "",
    theme: "",
    calendar,
    pageSize: "",
    defaultWarehouseId: "",
    defaultBankAccountId: "",
  });

  it("accepts each calendar the app offers", () => {
    for (const calendar of ["gregorian", "hijri", "dual"]) {
      const parsed = preferencesSchema.safeParse(raw(calendar));
      expect(parsed.success).toBe(true);
      expect(parsed.success && parsed.data.calendar).toBe(calendar);
    }
  });

  it("turns the empty choice into 'follow the company', not into a default", () => {
    const parsed = preferencesSchema.safeParse(raw(""));
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.calendar).toBeNull();
  });

  it("rejects a calendar the app does not render", () => {
    expect(preferencesSchema.safeParse(raw("islamic-tbla")).success).toBe(false);
  });
});
