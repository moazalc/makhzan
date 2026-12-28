import { describe, expect, it } from "vitest";
import { rowChange } from "@/modules/products/reprice-changes";

// ---------------------------------------------------------------------------
// What the pricing screen's Apply sends. It used to send every loaded row, so
// repricing three parts on page one also repriced every out-of-step part on the
// pages nobody opened. A row is now sent only when this says it changes.
// ---------------------------------------------------------------------------

const row = (over: Partial<Parameters<typeof rowChange>[0]> = {}) => ({
  sellPrice: "130.00",
  retailPrice: "150.00",
  bulkMarginPct: "30",
  retailMarginPct: "50",
  skip: null,
  ...over,
});
const draft = (over: Partial<Parameters<typeof rowChange>[1]> = {}) => ({
  bulkMargin: "30",
  retailMargin: "50",
  bulkPrice: "130",
  retailPrice: "150",
  ...over,
});

describe("rowChange", () => {
  it("counts an LYD-listed row as a change even at the same number — applying switches it to USD", () => {
    expect(rowChange(row({ currency: "LYD" }), draft(), "USD").changed).toBe(true);
    expect(rowChange(row({ currency: "USD" }), draft(), "USD").changed).toBe(false);
  });

  it("gives no up/down direction when the currency changes — 130 LYD to 25 USD is not a price cut", () => {
    const change = rowChange(row({ currency: "LYD" }), draft({ bulkPrice: "25", retailPrice: "30" }), "USD");
    expect(change).toMatchObject({ changed: true, direction: "none", crossCurrency: true });
    expect(rowChange(row({ currency: "USD" }), draft({ bulkPrice: "140" }), "USD")).toMatchObject({
      direction: "up",
      crossCurrency: false,
    });
  });

  it("is no change when the proposal is today's price — 130 and 130.00 agree", () => {
    expect(rowChange(row(), draft(), "USD")).toMatchObject({ changed: false, direction: "none" });
  });

  it("counts a price that moves, and which way", () => {
    const up = rowChange(row(), draft({ bulkPrice: "140", bulkMargin: "40" }), "USD");
    expect(up).toMatchObject({ changed: true, direction: "up" });
    expect(up.bulk).toEqual({ from: 130, to: 140, changed: true });

    const mixed = rowChange(row(), draft({ bulkPrice: "140", retailPrice: "140" }), "USD");
    expect(mixed.direction).toBe("mixed");
  });

  it("counts an out-of-step row nobody touched — its proposal differs from today", () => {
    // Cost went up; the policy now says 156, the shelf still says 130.
    expect(rowChange(row(), draft({ bulkPrice: "156" }), "USD").changed).toBe(true);
  });

  it("counts a retyped margin even when rounding leaves the price where it was", () => {
    // The rule stored on the product is what the next container is priced by.
    expect(rowChange(row(), draft({ bulkMargin: "30.2" }), "USD").changed).toBe(true);
  });

  it("never counts a row that cannot be repriced, or an emptied box", () => {
    expect(rowChange(row({ skip: "LOCKED" }), draft({ bulkPrice: "999" }), "USD").changed).toBe(false);
    expect(rowChange(row(), draft({ bulkPrice: "", bulkMargin: "" }), "USD").changed).toBe(false);
  });
});
