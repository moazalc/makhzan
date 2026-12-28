import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import {
  handCostMain,
  landedRateMain,
  nextAverageMain,
  receiptUnitMain,
  replayCostMain,
  type CostEvent,
} from "@/lib/cost-usd";

const d = (v: string | number) => new Prisma.Decimal(v);
const t = (ms: number) => new Date(1_700_000_000_000 + ms);

describe("receiptUnitMain", () => {
  it("a USD invoice's factor is exactly 1", () => {
    expect(receiptUnitMain(d("10.00"), d("7"), d("7"), d("1.2"))?.toString()).toBe("12");
  });
  it("an LYD invoice converts at its cash rate", () => {
    expect(receiptUnitMain(d("70.00"), d("1"), d("7"), d("1"))?.toString()).toBe("10");
  });
  it("null in, null out", () => {
    expect(receiptUnitMain(d("70"), d("1"), null, d("1"))).toBeNull();
    expect(receiptUnitMain(d("70"), d("1"), d("7"), null)).toBeNull();
    expect(landedRateMain(null, [])).toBeNull();
    expect(landedRateMain(d("1000"), [d("150"), null])).toBeNull();
    expect(landedRateMain(d("1000"), [])?.toString()).toBe("1");
    expect(landedRateMain(d("1000"), [d("150"), d("50")])?.toString()).toBe("1.2");
  });
});

describe("nextAverageMain", () => {
  it("follows the LYD rule", () => {
    expect(nextAverageMain(d(0), d(5), d(10), d(7))?.toString()).toBe("7");
    expect(nextAverageMain(d(-3), d(5), d(10), d(7))?.toString()).toBe("7");
    expect(nextAverageMain(d(10), null, d(10), d(7))?.toString()).toBe("7");
    expect(nextAverageMain(d(10), d(5), d(10), d(7))?.toString()).toBe("6");
    expect(nextAverageMain(d(10), d(5), d(10), null)).toBeNull();
    expect(nextAverageMain(d(1), d(1), d(2), d(2))?.toString()).toBe("1.666667");
  });
});

describe("handCostMain", () => {
  it("divides by the cash rate to 6 dp, null when unknown", () => {
    expect(handCostMain(d("10"), d("3"))?.toString()).toBe("3.333333");
    expect(handCostMain(null, d("3"))).toBeNull();
    expect(handCostMain(d("10"), null)).toBeNull();
  });
});

describe("replayCostMain", () => {
  it("replays two receipts and a counter sale in event order", () => {
    const events: CostEvent[] = [
      { kind: "movement", at: t(5), sourceType: "DELIVERY", sourceId: "dl", qty: d(-4), movementIds: ["m3"], deliveryLineIds: ["dline"] },
      { kind: "receipt", at: t(1), receiptId: "r2", qty: d(10), unitMain: d(7), movementIds: ["m2"] },
      { kind: "receipt", at: t(0), receiptId: "r1", qty: d(10), unitMain: d(5), movementIds: ["m1"] },
      { kind: "validation", at: t(5), invoiceLineIds: ["il"] },
    ];
    const r = replayCostMain(events);
    expect(r.invoiceLineMain.get("il")?.toString()).toBe("6");
    expect(r.deliveryLineMain.get("dline")?.toString()).toBe("6");
    expect(r.movementMain.get("m3")?.toString()).toBe("6");
    expect(r.movementMain.get("m1")?.toString()).toBe("5");
    expect(r.receiptMain.get("r2")?.toString()).toBe("7");
    expect(r.costPriceMain?.toString()).toBe("6");
  });

  it("a hand event sets the average; a manual stock-in does not", () => {
    const r = replayCostMain([
      { kind: "hand", at: t(0), id: "h", costMain: d(4) },
      { kind: "movement", at: t(1), sourceType: null, sourceId: null, qty: d(5), manualUnitMain: d(9), movementIds: ["m1"], deliveryLineIds: [] },
      { kind: "movement", at: t(2), sourceType: "TRANSFER", sourceId: null, qty: d(-1), movementIds: ["m2"], deliveryLineIds: ["x"] },
    ]);
    expect(r.costPriceMain?.toString()).toBe("4");
    expect(r.movementMain.get("m1")?.toString()).toBe("9");
    expect(r.movementMain.get("m2")).toBeNull();
    expect(r.deliveryLineMain.has("x")).toBe(false);
  });

  it("equal timestamps break ties by kind", () => {
    const r = replayCostMain([
      { kind: "receipt", at: t(0), receiptId: "r", qty: d(10), unitMain: d(8), movementIds: ["m"] },
      { kind: "hand", at: t(0), id: "h", costMain: d(4) },
    ]);
    // hand first: onHand is 0 so the receipt takes its own cost either way,
    // but the hand event must not overwrite the receipt's average afterwards.
    expect(r.costPriceMain?.toString()).toBe("8");
  });
});
