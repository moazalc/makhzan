import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import {
  handCostUsd,
  landedRateUsd,
  nextAverageUsd,
  receiptUnitUsd,
  replayCostUsd,
  type CostEvent,
} from "@/lib/cost-usd";

const d = (v: string | number) => new Prisma.Decimal(v);
const t = (ms: number) => new Date(1_700_000_000_000 + ms);

describe("receiptUnitUsd", () => {
  it("a USD invoice's factor is exactly 1", () => {
    expect(receiptUnitUsd(d("10.00"), d("7"), d("7"), d("1.2"))?.toString()).toBe("12");
  });
  it("an LYD invoice converts at its cash rate", () => {
    expect(receiptUnitUsd(d("70.00"), d("1"), d("7"), d("1"))?.toString()).toBe("10");
  });
  it("null in, null out", () => {
    expect(receiptUnitUsd(d("70"), d("1"), null, d("1"))).toBeNull();
    expect(receiptUnitUsd(d("70"), d("1"), d("7"), null)).toBeNull();
    expect(landedRateUsd(null, [])).toBeNull();
    expect(landedRateUsd(d("1000"), [d("150"), null])).toBeNull();
    expect(landedRateUsd(d("1000"), [])?.toString()).toBe("1");
    expect(landedRateUsd(d("1000"), [d("150"), d("50")])?.toString()).toBe("1.2");
  });
});

describe("nextAverageUsd", () => {
  it("follows the LYD rule", () => {
    expect(nextAverageUsd(d(0), d(5), d(10), d(7))?.toString()).toBe("7");
    expect(nextAverageUsd(d(-3), d(5), d(10), d(7))?.toString()).toBe("7");
    expect(nextAverageUsd(d(10), null, d(10), d(7))?.toString()).toBe("7");
    expect(nextAverageUsd(d(10), d(5), d(10), d(7))?.toString()).toBe("6");
    expect(nextAverageUsd(d(10), d(5), d(10), null)).toBeNull();
    expect(nextAverageUsd(d(1), d(1), d(2), d(2))?.toString()).toBe("1.666667");
  });
});

describe("handCostUsd", () => {
  it("divides by the cash rate to 6 dp, null when unknown", () => {
    expect(handCostUsd(d("10"), d("3"))?.toString()).toBe("3.333333");
    expect(handCostUsd(null, d("3"))).toBeNull();
    expect(handCostUsd(d("10"), null)).toBeNull();
  });
});

describe("replayCostUsd", () => {
  it("replays two receipts and a counter sale in event order", () => {
    const events: CostEvent[] = [
      { kind: "movement", at: t(5), sourceType: "DELIVERY", sourceId: "dl", qty: d(-4), movementIds: ["m3"], deliveryLineIds: ["dline"] },
      { kind: "receipt", at: t(1), receiptId: "r2", qty: d(10), unitUsd: d(7), movementIds: ["m2"] },
      { kind: "receipt", at: t(0), receiptId: "r1", qty: d(10), unitUsd: d(5), movementIds: ["m1"] },
      { kind: "validation", at: t(5), invoiceLineIds: ["il"] },
    ];
    const r = replayCostUsd(events);
    expect(r.invoiceLineUsd.get("il")?.toString()).toBe("6");
    expect(r.deliveryLineUsd.get("dline")?.toString()).toBe("6");
    expect(r.movementUsd.get("m3")?.toString()).toBe("6");
    expect(r.movementUsd.get("m1")?.toString()).toBe("5");
    expect(r.receiptUsd.get("r2")?.toString()).toBe("7");
    expect(r.costPriceUsd?.toString()).toBe("6");
  });

  it("a hand event sets the average; a manual stock-in does not", () => {
    const r = replayCostUsd([
      { kind: "hand", at: t(0), id: "h", costUsd: d(4) },
      { kind: "movement", at: t(1), sourceType: null, sourceId: null, qty: d(5), manualUnitUsd: d(9), movementIds: ["m1"], deliveryLineIds: [] },
      { kind: "movement", at: t(2), sourceType: "TRANSFER", sourceId: null, qty: d(-1), movementIds: ["m2"], deliveryLineIds: ["x"] },
    ]);
    expect(r.costPriceUsd?.toString()).toBe("4");
    expect(r.movementUsd.get("m1")?.toString()).toBe("9");
    expect(r.movementUsd.get("m2")).toBeNull();
    expect(r.deliveryLineUsd.has("x")).toBe(false);
  });

  it("equal timestamps break ties by kind", () => {
    const r = replayCostUsd([
      { kind: "receipt", at: t(0), receiptId: "r", qty: d(10), unitUsd: d(8), movementIds: ["m"] },
      { kind: "hand", at: t(0), id: "h", costUsd: d(4) },
    ]);
    // hand first: onHand is 0 so the receipt takes its own cost either way,
    // but the hand event must not overwrite the receipt's average afterwards.
    expect(r.costPriceUsd?.toString()).toBe("8");
  });
});
