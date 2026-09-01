import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asAnonymous } from "../helpers/auth";
import { preferredCalendar, documentCalendar } from "@/lib/preferences";

// ---------------------------------------------------------------------------
// The calendar joins locale and theme under the same fallback chain:
//   cookie → UserPreference → AppSettings → hardcoded default
// The cookie layer needs a request and isn't exercised here; it is a plain
// `if (isCalendar(cookie)) return cookie` above these calls (lib/calendar).
//
// `documentCalendar` deliberately does NOT consult the user. A printed invoice
// is the company's paper, and if it followed whoever pressed Print the same
// invoice would reprint differently for a different clerk.
// ---------------------------------------------------------------------------

describe("calendar preference resolution", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("falls back to Gregorian when nothing is configured", async () => {
    await asAnonymous();
    expect(await preferredCalendar()).toBe("gregorian");
  });

  it("prefers AppSettings over the hardcoded default", async () => {
    await asAnonymous();
    await prisma.appSettings.create({ data: { id: "app", defaultCalendar: "hijri" } });
    expect(await preferredCalendar()).toBe("hijri");
  });

  it("prefers the user's own preference over AppSettings", async () => {
    const user = await asSuperAdmin();
    await prisma.appSettings.create({ data: { id: "app", defaultCalendar: "hijri" } });
    await prisma.userPreference.create({ data: { userId: user.id, calendar: "dual" } });
    expect(await preferredCalendar()).toBe("dual");
  });

  it("treats a null preference as 'follow the company', not as Gregorian", async () => {
    const user = await asSuperAdmin();
    await prisma.appSettings.create({ data: { id: "app", defaultCalendar: "hijri" } });
    await prisma.userPreference.create({ data: { userId: user.id, calendar: null } });
    expect(await preferredCalendar()).toBe("hijri");
  });

  it("ignores a value that is not a calendar", async () => {
    const user = await asSuperAdmin();
    await prisma.userPreference.create({ data: { userId: user.id, calendar: "julian" } });
    expect(await preferredCalendar()).toBe("gregorian");
  });
});

describe("documentCalendar", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("defaults to Gregorian, leaving today's printed output unchanged", async () => {
    await asAnonymous();
    expect(await documentCalendar()).toBe("gregorian");
  });

  it("reads the company setting", async () => {
    await asAnonymous();
    await prisma.appSettings.create({ data: { id: "app", documentCalendar: "dual" } });
    expect(await documentCalendar()).toBe("dual");
  });

  it("does NOT follow the user who is printing", async () => {
    const user = await asSuperAdmin();
    await prisma.appSettings.create({ data: { id: "app", documentCalendar: "gregorian" } });
    await prisma.userPreference.create({ data: { userId: user.id, calendar: "hijri" } });
    expect(await documentCalendar()).toBe("gregorian");
  });
});
