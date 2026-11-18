import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { rateMoment, rateRowOn, usdRateFor } from "@/lib/fx";
import { usdRateAt } from "@/lib/measure";

// ---------------------------------------------------------------------------
// The DB side of the measurement rule: a USD row measures at its own rate, any
// other row at the table USD rate — and the backfill's in-memory lookup must
// answer exactly what `rateRowOn` answers, corrected rows included.
// ---------------------------------------------------------------------------

const at = (iso: string) => new Date(iso);

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("usdRateFor", () => {
  it("returns the row's own rate for USD and the table rate otherwise", async () => {
    await prisma.exchangeRate.create({
      data: {
        currency: "USD",
        effectiveFrom: new Date(Date.now() - 3_600_000),
        rateToBase: dec(10),
      },
    });
    const now = new Date();
    expect((await usdRateFor("USD", dec("11.5"), now))?.toString()).toBe(
      "11.5",
    );
    expect((await usdRateFor("LYD", dec(1), now))?.toString()).toBe("10");
    expect((await usdRateFor("AED", dec(3), now))?.toString()).toBe("10");
  });

  it("is null with no USD rate on file", async () => {
    await prisma.exchangeRate.deleteMany();
    expect(await usdRateFor("LYD", dec(1), new Date())).toBeNull();
  });
});

describe("usdRateAt", () => {
  it("skips corrected rows and matches rateRowOn", async () => {
    await prisma.exchangeRate.deleteMany();
    await prisma.exchangeRate.create({
      data: {
        currency: "USD",
        effectiveFrom: at("2026-08-20T00:00:00.000Z"),
        rateToBase: dec("9.5"),
      },
    });
    const wrong = await prisma.exchangeRate.create({
      data: {
        currency: "USD",
        effectiveFrom: at("2026-10-28T07:58:00.000Z"),
        rateToBase: dec(12),
      },
    });
    await prisma.exchangeRate.create({
      data: {
        currency: "USD",
        effectiveFrom: at("2026-10-28T07:58:00.000Z"),
        rateToBase: dec("12.5"),
        correctsId: wrong.id,
      },
    });
    await prisma.exchangeRate.create({
      data: {
        currency: "USD",
        effectiveFrom: at("2026-10-28T08:00:00.000Z"),
        rateToBase: dec(8),
      },
    });

    const rows = await prisma.exchangeRate.findMany({
      where: { currency: "USD", correctedBy: { is: null } },
      select: { effectiveFrom: true, createdAt: true, rateToBase: true },
    });
    const moments = [
      "2026-08-21T00:00:00.000Z",
      "2026-10-28T07:59:00.000Z",
      "2026-10-28T08:00:00.000Z",
      "2026-11-01T00:00:00.000Z",
    ].map(at);
    for (const m of moments) {
      // rateRowOn reads rateMoment(m, now); so must the in-memory lookup.
      expect(usdRateAt(rows, rateMoment(m))?.toString(), m.toISOString()).toBe(
        (await rateRowOn("USD", m))?.rate.toString(),
      );
    }
  });
});
