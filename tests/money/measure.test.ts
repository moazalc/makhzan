import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import {
  measureRate,
  plusMain,
  rateMoment,
  toMain,
  usdRateAt,
  type UsdRateRow,
} from "@/lib/measure";

// ---------------------------------------------------------------------------
// The USD measurement rule: usd = round(base ÷ usdRate, 2). A USD row carries
// its own rate as usdRate, so it measures back to its own amount; every other
// row reads the table USD rate at its moment.
// ---------------------------------------------------------------------------

const dec = (value: string | number) => new Prisma.Decimal(value);
const at = (iso: string) => new Date(iso);
const str = (value: Prisma.Decimal | null) =>
  value === null ? null : value.toFixed(2);

describe("toMain", () => {
  it("divides base by the rate and rounds to cents", () => {
    expect(str(toMain(dec(1000), dec(12)))).toBe("83.33");
    expect(str(toMain(dec(1000), dec(11)))).toBe("90.91");
    expect(str(toMain(dec(-1000), dec(8)))).toBe("-125.00");
    expect(toMain(dec(1000), null)).toBeNull();
  });
});

describe("plusMain", () => {
  it("propagates null", () => {
    expect(str(plusMain(dec(1), dec(2)))).toBe("3.00");
    expect(plusMain(null, dec(2))).toBeNull();
    expect(plusMain(dec(1), null)).toBeNull();
  });
});

describe("measureRate", () => {
  it("uses the row's own rate for USD", () => {
    expect(measureRate("USD", dec("11.5"), dec(10))?.toString()).toBe("11.5");
    expect(measureRate("LYD", dec(1), dec(10))?.toString()).toBe("10");
    expect(measureRate("AED", dec("3.2"), null)).toBeNull();
  });
});

describe("USD rows", () => {
  it("round-trip exactly for rates from 1.000001 to 1000", () => {
    const amounts = [
      "0.01",
      "0.05",
      "1",
      "99.99",
      "1234.56",
      "99999999999999.99",
    ];
    const rates = [
      "1.000001",
      "1.36",
      "4.999999",
      "5",
      "11.123457",
      "15",
      "999.999999",
      "1000",
    ];
    for (const a of amounts) {
      for (const r of rates) {
        const base = dec(a).mul(dec(r)).toDecimalPlaces(2);
        expect(toMain(base, dec(r))?.equals(dec(a)), `${a} @ ${r}`).toBe(true);
      }
    }
  });
});

describe("usdRateAt", () => {
  const row = (
    effectiveFrom: string,
    rate: string,
    createdAt = effectiveFrom,
  ): UsdRateRow => ({
    effectiveFrom: at(effectiveFrom),
    createdAt: at(createdAt),
    rateToBase: dec(rate),
  });

  it("picks the latest rate at or before the moment", () => {
    const rows = [
      row("2026-08-20T00:00:00.000Z", "9.5"),
      row("2026-10-28T07:58:00.000Z", "12"),
      row("2026-10-28T08:00:00.000Z", "8"),
    ];
    expect(usdRateAt(rows, at("2026-10-28T07:59:00.000Z"))?.toString()).toBe(
      "12",
    );
    expect(usdRateAt(rows, at("2026-10-28T08:00:00.000Z"))?.toString()).toBe(
      "8",
    );
    expect(usdRateAt(rows, at("2026-08-19T23:59:00.000Z"))).toBeNull();
  });

  it("breaks a tie on effectiveFrom by the later createdAt", () => {
    const rows = [
      row("2026-10-01T00:00:00.000Z", "11", "2026-10-01T00:00:01.000Z"),
      row("2026-10-01T00:00:00.000Z", "10", "2026-10-01T00:00:00.000Z"),
    ];
    expect(usdRateAt(rows, at("2026-10-02T00:00:00.000Z"))?.toString()).toBe(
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
