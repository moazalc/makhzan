import { perMain } from "../helpers/rates";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { currentRate, perMainRateOn, perMainRates, rateMoment, rateRowOn } from "@/lib/fx";
import { rateAt } from "@/lib/measure";

// ---------------------------------------------------------------------------
// The DB side of the measurement rule: the main currency is worth 1, any other
// its own table rate — and the move script's in-memory lookup must answer
// exactly what `rateRowOn` answers, corrected rows included.
// ---------------------------------------------------------------------------

const at = (iso: string) => new Date(iso);

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("today's rates", () => {
  it("each currency has its own, and the main one is 1", async () => {
    await prisma.currencyRate.create({
      data: { currency: "LYD", effectiveFrom: new Date(Date.now() - 3_600_000), rateToMain: perMain(10) },
    });
    expect((await currentRate("USD")).toString()).toBe("1");
    expect((await currentRate("LYD")).toString()).toBe("0.1");
    expect((await currentRate("AED")).toString()).toBe("0.272");
    expect((await perMainRateOn("LYD", new Date()))?.toString()).toBe("10");
    expect(await perMainRates()).toMatchObject({ USD: "1", LYD: "10" });
  });

  it("are null with none on file, never 1", async () => {
    await prisma.currencyRate.deleteMany();
    expect(await rateRowOn("LYD", new Date())).toBeNull();
    expect(await perMainRates()).toMatchObject({ USD: "1", LYD: null });
  });
});

describe("rateAt", () => {
  it("skips corrected rows and matches rateRowOn", async () => {
    await prisma.currencyRate.deleteMany();
    await prisma.currencyRate.create({
      data: {
        currency: "LYD",
        effectiveFrom: at("2026-08-20T00:00:00.000Z"),
        rateToMain: perMain("9.5"),
      },
    });
    const wrong = await prisma.currencyRate.create({
      data: {
        currency: "LYD",
        effectiveFrom: at("2026-10-28T07:58:00.000Z"),
        rateToMain: perMain(12),
      },
    });
    await prisma.currencyRate.create({
      data: {
        currency: "LYD",
        effectiveFrom: at("2026-10-28T07:58:00.000Z"),
        rateToMain: perMain("12.5"),
        correctsId: wrong.id,
      },
    });
    await prisma.currencyRate.create({
      data: {
        currency: "LYD",
        effectiveFrom: at("2026-10-28T08:00:00.000Z"),
        rateToMain: perMain(8),
      },
    });

    const rows = await prisma.currencyRate.findMany({
      where: { currency: "LYD", correctedBy: { is: null } },
      select: { effectiveFrom: true, createdAt: true, rateToMain: true },
    });
    const moments = [
      "2026-08-21T00:00:00.000Z",
      "2026-10-28T07:59:00.000Z",
      "2026-10-28T08:00:00.000Z",
      "2026-11-01T00:00:00.000Z",
    ].map(at);
    for (const m of moments) {
      // rateRowOn reads rateMoment(m, now); so must the in-memory lookup.
      expect(rateAt(rows, rateMoment(m))?.toString(), m.toISOString()).toBe(
        (await rateRowOn("LYD", m))?.rate.toString(),
      );
    }
  });
});
