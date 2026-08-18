import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { orgName } from "@/lib/org-name";
import { getOrganizationName } from "@/modules/organization/service";
import { getSettings } from "@/modules/settings/service";

// ---------------------------------------------------------------------------
// The bilingual company name and the shell-branding switch.
//
// `orgName` is the whole of the first behaviour: one rule, used by the topbar
// and by every letterhead, so an Arabic invoice can never come out with the
// English name when an Arabic one was entered — and DOES come out with the
// English one when it wasn't, which is the fallback a single-name company
// depends on.
// ---------------------------------------------------------------------------

describe("orgName", () => {
  it("shows the Arabic name only to an Arabic reader", () => {
    const org = { name: "7BRO for Auto Parts", nameAr: "سبعة برو لقطع الغيار" };
    expect(orgName(org, "ar")).toBe("سبعة برو لقطع الغيار");
    expect(orgName(org, "en")).toBe("7BRO for Auto Parts");
  });

  it("falls back to the default name when no Arabic one was entered", () => {
    const org = { name: "7BRO", nameAr: null };
    expect(orgName(org, "ar")).toBe("7BRO");
  });

  it("ignores a whitespace-only Arabic name", () => {
    expect(orgName({ name: "7BRO", nameAr: "   " }, "ar")).toBe("7BRO");
  });

  it("returns null when there is no organization at all", () => {
    expect(orgName(null, "ar")).toBeNull();
    expect(orgName({ name: null }, "en")).toBeNull();
  });
});

describe("shell branding", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("reads both names for the shell", async () => {
    await asSuperAdmin();
    await prisma.organization.create({
      data: { id: "org", name: "7BRO", nameAr: "سبعة برو" },
    });

    expect(await getOrganizationName()).toEqual({ name: "7BRO", nameAr: "سبعة برو" });
  });

  it("defaults to wearing the company's own branding", async () => {
    await asSuperAdmin();
    expect((await getSettings()).useCompanyBranding).toBe(true);
  });

  it("can be switched off without touching the uploaded logo", async () => {
    await asSuperAdmin();
    await prisma.organization.create({
      data: { id: "org", name: "7BRO", logoPath: "org/logo.png" },
    });
    await prisma.appSettings.create({ data: { id: "app", useCompanyBranding: false } });

    expect((await getSettings()).useCompanyBranding).toBe(false);
    // The switch is presentation, not deletion: the logo is still there for
    // documents, which ignore the flag entirely.
    const org = await prisma.organization.findUnique({ where: { id: "org" } });
    expect(org?.logoPath).toBe("org/logo.png");
  });
});
