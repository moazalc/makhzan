import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { FxError, rateOn, resolveRate, toBase } from "@/lib/fx";

// ---------------------------------------------------------------------------
// The FX chokepoint (spec §3.5.5). Two invariants matter more than the rest:
//
//   1. `rateOn` NEVER guesses. A missing rate throws, because the alternative —
//      quietly using 1 — turns a $1,000 freight bill into 1,000 dinars, and
//      nothing downstream can tell the difference afterwards.
//   2. `resolveRate` is the single guard, so a same-currency pair can only ever
//      be 1 and a cross-currency pair can never be rate-less.
//
// `resetDb` leaves no AppSettings row, so the base currency falls back to the
// DEFAULT_SETTINGS value (LYD) — the same path a fresh, unseeded install takes.
// ---------------------------------------------------------------------------

/** Record a rate the way the settings page would. */
function putRate(currency: "USD" | "AED", day: string, rateToBase: string) {
  return prisma.exchangeRate.create({
    data: {
      currency,
      effectiveFrom: new Date(`${day}T00:00:00.000Z`),
      rateToBase: dec(rateToBase),
    },
  });
}

const on = (day: string) => new Date(`${day}T00:00:00.000Z`);

describe("rateOn", () => {
  beforeEach(async () => {
    await resetDb();
    // resetDb seeds opening rates for every test (mirroring prisma/seed.ts).
    // These tests are ABOUT rate resolution, so they start from an empty table
    // and record exactly the rows they mean to reason about.
    await prisma.exchangeRate.deleteMany();
    await asSuperAdmin();
  });

  it("returns 1 for the base currency, which never gets a row", async () => {
    expect((await rateOn("LYD", on("2026-07-31"))).equals(dec(1))).toBe(true);
    expect(await prisma.exchangeRate.count()).toBe(0);
  });

  it("picks the latest row at or before the date, not the nearest", async () => {
    await putRate("USD", "2026-07-01", "9");
    await putRate("USD", "2026-07-20", "9.5");
    await putRate("USD", "2026-08-01", "10");

    // On the 20th the new rate is already in force (>= not >).
    expect((await rateOn("USD", on("2026-07-20"))).equals(dec("9.5"))).toBe(true);
    // A day with no row of its own inherits the last one, rather than reaching
    // forward to the closer future rate.
    expect((await rateOn("USD", on("2026-07-25"))).equals(dec("9.5"))).toBe(true);
    expect((await rateOn("USD", on("2026-07-05"))).equals(dec(9))).toBe(true);
  });

  it("throws NO_RATE rather than defaulting to 1 when there is none", async () => {
    await expect(rateOn("USD", on("2026-07-31"))).rejects.toBeInstanceOf(FxError);
    await expect(rateOn("USD", on("2026-07-31"))).rejects.toMatchObject({ code: "NO_RATE" });
  });

  it("throws NO_RATE for a date BEFORE the first recorded rate", async () => {
    // The dangerous near-miss: rates exist, just not yet on that day. Reaching
    // backwards past the start of the table would invent history.
    await putRate("USD", "2026-07-01", "9");
    await expect(rateOn("USD", on("2026-06-30"))).rejects.toMatchObject({ code: "NO_RATE" });
  });
});

describe("resolveRate", () => {
  beforeEach(async () => {
    await resetDb();
    await prisma.exchangeRate.deleteMany();
    await asSuperAdmin();
  });

  it("forces 1 for a matched pair, with or without a supplied rate", () => {
    expect(resolveRate("LYD", "LYD").equals(dec(1))).toBe(true);
    expect(resolveRate("LYD", "LYD", "1").equals(dec(1))).toBe(true);
    expect(resolveRate("LYD", "LYD", "").equals(dec(1))).toBe(true);
  });

  it("rejects a non-1 rate on a matched pair instead of ignoring it", () => {
    // Silently discarding it would post a number the user didn't ask for.
    expect(() => resolveRate("USD", "USD", "9")).toThrow(FxError);
    expect(() => resolveRate("USD", "USD", "9")).toThrow(/RATE_NOT_ONE/);
  });

  it("rejects a mismatched pair that arrives without a rate", () => {
    expect(() => resolveRate("USD", "LYD")).toThrow(/RATE_REQUIRED/);
    expect(() => resolveRate("USD", "LYD", "")).toThrow(/RATE_REQUIRED/);
  });

  it("rejects zero, negative and unparseable rates", () => {
    for (const bad of ["0", "-1", "abc", "1.2.3"]) {
      expect(() => resolveRate("USD", "LYD", bad)).toThrow(/RATE_INVALID/);
    }
  });

  it("takes a valid cross-currency rate as given", () => {
    expect(resolveRate("USD", "LYD", "9.4").equals(dec("9.4"))).toBe(true);
  });
});

describe("toBase", () => {
  it("rounds to money precision, not to the rate's", () => {
    // 10 × 9.4375 = 94.375 → 94.38. A rate carries six decimals; the result of
    // applying it is money and carries two.
    expect(toBase(dec(10), dec("9.4375")).equals(dec("94.38"))).toBe(true);
  });
});
