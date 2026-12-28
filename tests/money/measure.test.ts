import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import {
  invertRate,
  mainValue,
  perMainOf,
  plusMain,
  rateAt,
  rateMoment,
  sameRate,
  type RateRow,
} from "@/lib/measure";

// ---------------------------------------------------------------------------
// The measurement rule: main = round(amount × rateToMain, 2). A row in the main
// currency carries 1; every other reads its own currency's rate at its moment.
// ---------------------------------------------------------------------------

const dec = (value: string | number) => new Prisma.Decimal(value);
const at = (iso: string) => new Date(iso);
const str = (value: Prisma.Decimal | null) =>
  value === null ? null : value.toFixed(2);

describe("mainValue", () => {
  it("multiplies by the rate and rounds to cents", () => {
    expect(str(mainValue(dec(1000), invertRate(dec(12))))).toBe("83.33");
    expect(str(mainValue(dec(1000), invertRate(dec(11))))).toBe("90.91");
    expect(str(mainValue(dec(-1000), invertRate(dec(8))))).toBe("-125.00");
    expect(str(mainValue(dec("12.34"), dec(1)))).toBe("12.34");
    expect(mainValue(dec(1000), null)).toBeNull();
  });

  it("a half cent stays a half cent through a stored rate", () => {
    // 0.03 ÷ 1.2 is exactly 0.025, but 1/1.2 is stored as 0.833333333333333.
    expect(str(mainValue(dec("0.03"), invertRate(dec("1.2"))))).toBe("0.03");
  });
});

describe("plusMain", () => {
  it("propagates null", () => {
    expect(str(plusMain(dec(1), dec(2)))).toBe("3.00");
    expect(plusMain(null, dec(2))).toBeNull();
    expect(plusMain(dec(1), null)).toBeNull();
  });
});

describe("a rate typed the way people say it", () => {
  const rates = ["1.000001", "1.36", "4.999999", "7.3", "11.123457", "999.999999", "1000"];

  it("reads back as typed after being stored the other way round", () => {
    for (const r of rates) {
      expect(perMainOf(invertRate(dec(r))).toString(), r).toBe(dec(r).toString());
      expect(sameRate(invertRate(invertRate(dec(r))), dec(r)), r).toBe(true);
    }
    expect(sameRate(dec("7.3"), dec("7.300001"))).toBe(false);
  });

  it("the most a money column holds comes to the cent of the exact division", () => {
    for (const a of ["0.01", "99.99", "1234.56", "9999999999.99"]) {
      for (const r of rates) {
        expect(str(mainValue(dec(a), invertRate(dec(r)))), `${a} @ ${r}`).toBe(dec(a).div(dec(r)).toDecimalPlaces(8).toFixed(2));
      }
    }
  });
});

describe("rateAt", () => {
  const row = (
    effectiveFrom: string,
    rate: string,
    createdAt = effectiveFrom,
  ): RateRow => ({
    effectiveFrom: at(effectiveFrom),
    createdAt: at(createdAt),
    rateToMain: dec(rate),
  });

  it("picks the latest rate at or before the moment", () => {
    const rows = [
      row("2026-08-20T00:00:00.000Z", "9.5"),
      row("2026-10-28T07:58:00.000Z", "12"),
      row("2026-10-28T08:00:00.000Z", "8"),
    ];
    expect(rateAt(rows, at("2026-10-28T07:59:00.000Z"))?.toString()).toBe(
      "12",
    );
    expect(rateAt(rows, at("2026-10-28T08:00:00.000Z"))?.toString()).toBe(
      "8",
    );
    expect(rateAt(rows, at("2026-08-19T23:59:00.000Z"))).toBeNull();
  });

  it("breaks a tie on effectiveFrom by the later createdAt", () => {
    const rows = [
      row("2026-10-01T00:00:00.000Z", "11", "2026-10-01T00:00:01.000Z"),
      row("2026-10-01T00:00:00.000Z", "10", "2026-10-01T00:00:00.000Z"),
    ];
    expect(rateAt(rows, at("2026-10-02T00:00:00.000Z"))?.toString()).toBe(
      "11",
    );
  });
});

describe("rateMoment", () => {
  it("is unchanged: a backdated day at its end, and today at now", () => {
    const now = at("2026-10-27T10:30:00.000Z");
    expect(rateMoment(at("2026-10-20T00:00:00.000Z"), now).toISOString()).toBe(
      "2026-10-20T23:59:59.999Z",
    );
    expect(rateMoment(at("2026-10-27T00:00:00.000Z"), now)).toEqual(now);
    expect(rateMoment(at("2026-11-02T00:00:00.000Z"), now)).toEqual(now);
  });
});
