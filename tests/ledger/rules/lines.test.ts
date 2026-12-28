import { perMain } from "../../helpers/rates";
import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { clearedMain, currencyPerMain, debit, requireMain, usdHeld, usdOf } from "@/lib/ledger/rules/lines";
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

  it("currencyPerMain", () => {
    expect(currencyPerMain("USD", D(1)).toString()).toBe("1");
    expect(currencyPerMain("LYD", perMain(7)).toString()).toBe("7");
    expect(currencyPerMain("AED", D("1.9").div(7)).toString()).toBe("3.68421052632");
    expect(() => currencyPerMain("LYD", null)).toThrow(RuleError);
    try {
      currencyPerMain("LYD", null);
    } catch (e) {
      expect((e as RuleError).code).toBe("MISSING_USD");
    }
  });

  it("requireMain refuses null", () => {
    try {
      requireMain(null, "invoice.totalMain");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(RuleError);
      expect((e as RuleError).code).toBe("MISSING_USD");
      expect((e as RuleError).message).toContain("invoice.totalMain");
    }
  });

  it("usdOf measures like the stored columns", () => {
    expect(usdOf(D(1400), "LYD", perMain("7.2")).toFixed(2)).toBe("194.44");
    expect(usdOf(D(100), "USD", D(1)).toFixed(2)).toBe("100.00");
    expect(() => usdOf(D(1400), "LYD", null)).toThrow(expect.objectContaining({ code: "MISSING_USD" }));
  });

  it("clearedMain instalments add up to the booked figure", () => {
    const parts = [D("33.33"), D("33.33"), D("33.34")];
    let before = D(0);
    let sum = D(0);
    for (const part of parts) {
      sum = sum.plus(clearedMain(D("14.29"), D(100), before, part));
      before = before.plus(part);
    }
    expect(sum.toFixed(2)).toBe("14.29");
  });

  it("clearedMain refuses more than the total", () => {
    expect(() => clearedMain(D(100), D(100), D(70), D("30.01"))).toThrow(
      expect.objectContaining({ code: "INVALID_FACTS" }),
    );
  });
});
