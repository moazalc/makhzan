import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import {
  effectivePolicy,
  isRepriceable,
  marginFromPrice,
  priceDrift,
  priceFromMargin,
  reconcileMargin,
  roundPrice,
  suggestPrices,
} from "@/modules/products/pricing";

const d = (v: string | number) => new Prisma.Decimal(v);

describe("priceFromMargin", () => {
  it("marks cost up by the percentage", () => {
    expect(priceFromMargin(d(100), d(30), "LYD").toString()).toBe("130");
  });

  it("rounds to a whole unit — a shelf price is not four decimal places", () => {
    // 115.79 x 1.30 = 150.527 → 151. A moving weighted-average cost hands us a
    // fresh set of decimals every receipt; the price should not inherit them.
    expect(priceFromMargin(d("115.79"), d(30), "LYD").toString()).toBe("151");
  });

  it("rounds half away from zero, the direction a human expects", () => {
    expect(priceFromMargin(d(101), d(50), "LYD").toString()).toBe("152"); // 151.5
  });

  it("a zero margin prices at cost", () => {
    expect(priceFromMargin(d("99.60"), d(0), "LYD").toString()).toBe("100");
  });

  it("accepts a negative margin — selling under cost is a decision, not an error", () => {
    expect(priceFromMargin(d(100), d(-10), "LYD").toString()).toBe("90");
  });

  it("handles fractional percentages", () => {
    expect(priceFromMargin(d(200), d("12.5"), "LYD").toString()).toBe("225");
  });
});

describe("marginFromPrice", () => {
  it("is the inverse of priceFromMargin", () => {
    expect(marginFromPrice(d(100), d(130))!.toString()).toBe("30");
  });

  it("reads margin OVER COST, not of the price", () => {
    // The margin-on-revenue convention would say 23.077 here. Cost-plus is
    // what the business prices with, and the only reading that inverts.
    expect(marginFromPrice(d(100), d(130))!.toString()).not.toBe("23.077");
  });

  it("is null when there is no cost — a margin over nothing is unknown, not zero", () => {
    expect(marginFromPrice(null, d(130))).toBeNull();
    expect(marginFromPrice(d(0), d(130))).toBeNull();
  });

  it("is null when there is no price", () => {
    expect(marginFromPrice(d(100), null)).toBeNull();
  });

  it("goes negative when the price is under cost", () => {
    expect(marginFromPrice(d(100), d(90))!.toString()).toBe("-10");
  });

  it("round-trips a hand-typed price back to a policy", () => {
    // He types 145 on a part costing 115: the product should now claim 26.087%,
    // not keep asserting a 30% it is no longer following.
    const implied = marginFromPrice(d(115), d(145))!;
    expect(implied.toString()).toBe("26.087");
    expect(priceFromMargin(d(115), implied, "LYD").toString()).toBe("145");
  });
});

describe("isRepriceable", () => {
  it("needs a USD cost", () => {
    expect(isRepriceable({ costPriceMain: null })).toBe(false);
    expect(isRepriceable({ costPriceMain: d(0) })).toBe(false);
  });

  it("allows any product with a USD cost, whatever it is listed in today", () => {
    // Applying a price switches the product to USD, so an LYD-listed part is
    // repriced rather than skipped.
    expect(isRepriceable({ costPriceMain: d(10) })).toBe(true);
  });
});

describe("effectivePolicy", () => {
  const defaults = { bulkMarginPct: d(20), retailMarginPct: d(40) };

  it("prefers the product's own margins", () => {
    const p = effectivePolicy({ bulkMarginPct: d(25), retailMarginPct: d(45) }, defaults);
    expect(p.bulkMarginPct.toString()).toBe("25");
    expect(p.retailMarginPct.toString()).toBe("45");
  });

  it("falls back to the app default per tier, independently", () => {
    // A considered bulk margin and no retail one is a normal state; making the
    // pair all-or-nothing would throw away the half that was set.
    const p = effectivePolicy({ bulkMarginPct: d(25), retailMarginPct: null }, defaults);
    expect(p.bulkMarginPct.toString()).toBe("25");
    expect(p.retailMarginPct.toString()).toBe("40");
  });

  it("keeps an explicit zero rather than treating it as unset", () => {
    const p = effectivePolicy({ bulkMarginPct: d(0), retailMarginPct: null }, defaults);
    expect(p.bulkMarginPct.toString()).toBe("0");
  });
});

describe("suggestPrices + priceDrift", () => {
  const policy = { bulkMarginPct: d(25), retailMarginPct: d(40) };

  it("prices both tiers off one cost", () => {
    const s = suggestPrices(d(100), policy, "LYD");
    expect(s.sellPrice.toString()).toBe("125");
    expect(s.retailPrice.toString()).toBe("140");
  });

  it("reports no drift when the stored prices already match", () => {
    const s = suggestPrices(d(100), policy, "LYD");
    expect(priceDrift({ sellPrice: d(125), retailPrice: d(140) }, s)).toBe(false);
  });

  it("ignores trailing zeros — 130 and 130.00 are the same price", () => {
    const s = suggestPrices(d(100), policy, "LYD");
    expect(priceDrift({ sellPrice: d("125.00"), retailPrice: d("140.000") }, s)).toBe(false);
  });

  it("reports drift when a cost moved and the price did not follow", () => {
    const s = suggestPrices(d(115), policy, "LYD"); // 144 / 161
    expect(priceDrift({ sellPrice: d(125), retailPrice: d(140) }, s)).toBe(true);
  });

  it("treats a missing price as drift — an unpriced product needs attention", () => {
    const s = suggestPrices(d(100), policy, "LYD");
    expect(priceDrift({ sellPrice: null, retailPrice: d(140) }, s)).toBe(true);
  });
});

describe("roundPrice", () => {
  it("is exposed so the UI can round the same way the service does", () => {
    expect(roundPrice(d("150.527"), "LYD").toString()).toBe("151");
    expect(roundPrice(d("150.4"), "LYD").toString()).toBe("150");
  });
});

describe("reconcileMargin", () => {
  it("keeps the typed margin when the pair already agrees", () => {
    // He typed 30 and the form filled 130 in for him. Storing a re-derived
    // 30.000 is fine, but storing something he never typed is not — and on a
    // rounded price that is exactly what re-deriving does (see below).
    expect(reconcileMargin(d(100), d(130), d(30), "LYD")!.toString()).toBe("30");
  });

  it("keeps the typed margin even when rounding moved the price", () => {
    // cost 115, margin 30 → 149.5 → rounds to 150. The pair still AGREES
    // (150 is what 30% produces), so 30 stands rather than becoming 30.435.
    expect(priceFromMargin(d(115), d(30), "LYD").toString()).toBe("150");
    expect(reconcileMargin(d(115), d(150), d(30), "LYD")!.toString()).toBe("30");
  });

  it("restates the margin when a price was typed over the calculation", () => {
    // He overrode the 150 with a round 145. The product must stop claiming 30%.
    expect(reconcileMargin(d(115), d(145), d(30), "LYD")!.toString()).toBe("26.087");
  });

  it("derives a margin when none was submitted at all", () => {
    expect(reconcileMargin(d(100), d(130), null, "LYD")!.toString()).toBe("30");
  });

  it("leaves the submitted margin alone when there is no cost to measure against", () => {
    expect(reconcileMargin(null, d(130), d(30), "LYD")!.toString()).toBe("30");
    expect(reconcileMargin(d(0), d(130), d(30), "LYD")!.toString()).toBe("30");
  });

  it("keeps the submitted margin when there is no price yet", () => {
    expect(reconcileMargin(d(100), null, d(30), "LYD")!.toString()).toBe("30");
  });

  it("round-trips: whatever it stores reproduces the stored price", () => {
    for (const [cost, price] of [[115, 145], [100, 130], [22, 31], [7, 9]] as const) {
      const margin = reconcileMargin(d(cost), d(price), null, "LYD")!;
      expect(priceFromMargin(d(cost), margin, "LYD").toString()).toBe(String(price));
    }
  });
});

describe("USD rounding", () => {
  it("prices USD to the cent", () => {
    expect(priceFromMargin(d("1.2"), d(30), "USD").toString()).toBe("1.56");
    expect(priceFromMargin(d("1.2"), d(30), "LYD").toString()).toBe("2");
  });
});
