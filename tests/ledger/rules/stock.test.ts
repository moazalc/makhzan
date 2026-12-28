import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { expectBalanced } from "../../helpers/ledger";
import { manualStockMovement, type ManualMovementFacts } from "@/lib/ledger/rules/stock";
import { RuleError, type RuleEntry } from "@/lib/ledger/rules/types";

const D = (v: string | number) => new Prisma.Decimal(v);
const date = new Date("2026-12-05T10:00:00Z");
const mv = (o: Partial<ManualMovementFacts> = {}): ManualMovementFacts => ({
  movementId: "m1", date, productId: "p1", type: "ADJUSTMENT", reasonCode: "DAMAGE",
  qtyDelta: D(-2), unitCostMain: D("12.5"), ...o,
});
const one = (e: RuleEntry, key: string, side: string) => {
  const r = e.lines.filter((l) => "system" in l.account && l.account.system === key && l.side === side);
  expect(r).toHaveLength(1);
  return r[0];
};
const refusal = (fn: () => unknown, code: string) => {
  try { fn(); } catch (e) {
    expect(e).toBeInstanceOf(RuleError);
    expect((e as RuleError).code).toBe(code);
    return;
  }
  throw new Error("expected a RuleError");
};

describe("manual stock movements", () => {
  it("opening stock goes against opening balances", () => {
    const e = manualStockMovement(mv({ type: "INITIAL", reasonCode: null, qtyDelta: D(10), unitCostMain: D(5) }));
    expectBalanced(e);
    expect(e.sourceType).toBe("STOCK_MOVEMENT");
    expect(e.sourceId).toBe("m1");
    const stock = one(e, "stock", "debit");
    expect(stock.usd.toFixed(2)).toBe("50.00");
    expect(stock.productId).toBe("p1");
    expect(one(e, "openingBalances", "credit").usd.toFixed(2)).toBe("50.00");
  });

  it("a damage write-off goes to stock differences", () => {
    const e = manualStockMovement(mv());
    expectBalanced(e);
    expect(one(e, "stockDifferences", "debit").usd.toFixed(2)).toBe("25.00");
    const stock = one(e, "stock", "credit");
    expect(stock.usd.toFixed(2)).toBe("25.00");
    expect(stock.productId).toBe("p1");
  });

  it("an opening recount goes against opening balances", () => {
    const e = manualStockMovement(mv({ reasonCode: "OPENING", qtyDelta: D(4), unitCostMain: D(10) }));
    expectBalanced(e);
    expect(one(e, "stock", "debit").usd.toFixed(2)).toBe("40.00");
    expect(one(e, "openingBalances", "credit").usd.toFixed(2)).toBe("40.00");
  });

  it("a manual stock-in goes to stock differences", () => {
    const e = manualStockMovement(mv({ type: "PURCHASE_IN", reasonCode: null, qtyDelta: D(3), unitCostMain: D(7) }));
    expectBalanced(e);
    expect(one(e, "stock", "debit").usd.toFixed(2)).toBe("21.00");
    expect(one(e, "stockDifferences", "credit").usd.toFixed(2)).toBe("21.00");
  });

  it("a movement with no cost is refused", () => {
    refusal(() => manualStockMovement(mv({ unitCostMain: null })), "MISSING_COST");
  });

  it("a zero-quantity movement is refused", () => {
    refusal(() => manualStockMovement(mv({ qtyDelta: D(0) })), "INVALID_FACTS");
  });

  it("a movement worth less than a cent is refused rather than posting nothing", () => {
    refusal(() => manualStockMovement(mv({ qtyDelta: D(1), unitCostMain: D(0) })), "INVALID_FACTS");
    refusal(() => manualStockMovement(mv({ qtyDelta: D("0.001"), unitCostMain: D("0.5") })), "INVALID_FACTS");
  });
});
