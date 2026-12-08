import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { periodOf } from "@/lib/ledger/post";
import {
  currentPeriod,
  firstDayDate,
  firstOpenDate,
  isPeriodClosedRow,
  nextPeriod,
  periodEnd,
  periodStart,
  prevPeriod,
} from "@/lib/ledger/periods";

const TZ = "Africa/Tripoli";

describe("period arithmetic", () => {
  it("period bounds round-trip in UTC+2", () => {
    for (let m = 1; m <= 12; m++) {
      const p = `2026-${String(m).padStart(2, "0")}`;
      expect(periodOf(periodStart(p, TZ), TZ)).toBe(p);
      expect(periodOf(periodEnd(p, TZ), TZ)).toBe(p);
      expect(periodEnd(p, TZ).getTime() + 1).toBe(periodStart(nextPeriod(p), TZ).getTime());
      expect(prevPeriod(nextPeriod(p))).toBe(p);
    }
    expect(periodStart("2026-03", TZ).toISOString()).toBe("2026-02-28T22:00:00.000Z");
    expect(nextPeriod("2026-12")).toBe("2027-01");
    expect(prevPeriod("2026-01")).toBe("2025-12");
  });

  it("the first day is UTC midnight of the 1st when that is still in the month", () => {
    for (let m = 1; m <= 12; m++) {
      const p = `2026-${String(m).padStart(2, "0")}`;
      expect(firstDayDate(p, TZ).toISOString()).toBe(`${p}-01T00:00:00.000Z`);
      expect(periodOf(firstDayDate(p, TZ), TZ)).toBe(p);
    }
    // West of UTC, midnight UTC on the 1st is still the previous month: fall back to the true start.
    const ny = "America/New_York";
    expect(firstDayDate("2026-05", ny).getTime()).toBe(periodStart("2026-05", ny).getTime());
    expect(periodOf(firstDayDate("2026-05", ny), ny)).toBe("2026-05");
  });

  it("the current period is the business month", () => {
    // 23:30 UTC on 31 Jan is already 1 Feb in Tripoli.
    expect(currentPeriod(new Date("2026-01-31T23:30:00Z"), TZ)).toBe("2026-02");
    expect(currentPeriod(new Date("2026-01-31T21:30:00Z"), TZ)).toBe("2026-01");
  });
});

describe("first open date", () => {
  beforeEach(resetDb);

  it("first open date skips closed months", async () => {
    await prisma.accountingPeriod.createMany({
      data: [
        { period: "2026-03", closedAt: new Date() },
        { period: "2026-04", closedAt: new Date() },
        // A reopened month: a row with no closedAt is open.
        { period: "2026-05", closedAt: null },
      ],
    });
    expect(await isPeriodClosedRow(prisma, "2026-03")).toBe(true);
    expect(await isPeriodClosedRow(prisma, "2026-05")).toBe(false);
    expect(await isPeriodClosedRow(prisma, "2026-06")).toBe(false);
    // Months before the latest closed one are closed even without their own row.
    expect(await isPeriodClosedRow(prisma, "2026-02")).toBe(true);
    expect(await isPeriodClosedRow(prisma, "2025-11")).toBe(true);

    const march = new Date("2026-03-10T10:00:00Z");
    expect((await firstOpenDate(prisma, march)).toISOString()).toBe("2026-05-01T00:00:00.000Z");
    const beforeAnyRow = new Date("2025-11-10T10:00:00Z");
    expect((await firstOpenDate(prisma, beforeAnyRow)).toISOString()).toBe("2026-05-01T00:00:00.000Z");
    const may = new Date("2026-05-20T10:00:00Z");
    expect(await firstOpenDate(prisma, may)).toBe(may);
  });
});
