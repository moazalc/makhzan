import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { clearedUsd, currencyPerUsd, debit, requireUsd, usdHeld, usdOf } from "@/lib/ledger/rules/lines";
import { RuleError } from "@/lib/ledger/rules/types";

const D = (v: string | number) => new Prisma.Decimal(v);
const ref = { system: "sales" } as const;

describe("rule line helpers", () => {
  it("debit flips to a credit when negative and vanishes at zero", () => {
    const flipped = debit(ref, D(-5), usdHeld(D(-5)));
    expect(flipped).toHaveLength(1);
    expect(flipped[0].side).toBe("credit");
    expect(flipped[0].usd.toFixed(2)).toBe("5.00");
    expect(debit(ref, D(0), usdHeld(D(0)))).toEqual([]);
  });

  it("currencyPerUsd", () => {
    expect(currencyPerUsd("USD", D(1), null).toString()).toBe("1");
    expect(currencyPerUsd("LYD", D(1), D(7)).toString()).toBe("7");
    expect(currencyPerUsd("AED", D("1.9"), D(7)).toString()).toBe("3.684211");
    expect(() => currencyPerUsd("LYD", D(1), null)).toThrow(RuleError);
    try {
      currencyPerUsd("LYD", D(1), null);
    } catch (e) {
      expect((e as RuleError).code).toBe("MISSING_USD");
    }
  });

  it("requireUsd refuses null", () => {
    try {
      requireUsd(null, "invoice.totalUsd");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(RuleError);
      expect((e as RuleError).code).toBe("MISSING_USD");
      expect((e as RuleError).message).toContain("invoice.totalUsd");
    }
  });

  it("usdOf measures like the stored columns", () => {
    expect(usdOf(D(1400), "LYD", D(1), D("7.2")).toFixed(2)).toBe("194.44");
    expect(usdOf(D(100), "USD", D(7), D(7)).toFixed(2)).toBe("100.00");
    expect(() => usdOf(D(1400), "LYD", D(1), null)).toThrow(expect.objectContaining({ code: "MISSING_USD" }));
  });

  it("clearedUsd instalments add up to the booked figure", () => {
    const parts = [D("33.33"), D("33.33"), D("33.34")];
    let before = D(0);
    let sum = D(0);
    for (const part of parts) {
      sum = sum.plus(clearedUsd(D("14.29"), D(100), before, part));
      before = before.plus(part);
    }
    expect(sum.toFixed(2)).toBe("14.29");
  });

  it("clearedUsd refuses more than the total", () => {
    expect(() => clearedUsd(D(100), D(100), D(70), D("30.01"))).toThrow(
      expect.objectContaining({ code: "INVALID_FACTS" }),
    );
  });
});
