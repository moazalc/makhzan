import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { moveWorth } from "@/lib/book-worth";

// The spec's worked examples (docs/superpowers/specs/2026-12-28-main-currency-design.md),
// on the pure function.

const d = (v: string | number) => new Prisma.Decimal(v);
const move = (balance: string, worth: string, amountDelta: string, valueDelta: string) => {
  const r = moveWorth({ balance: d(balance), worth: d(worth), amountDelta: d(amountDelta), valueDelta: d(valueDelta) });
  return [r.worthDelta.toFixed(2), r.gainLoss.toFixed(2)];
};

describe("book worth", () => {
  it("money in adds its value that day", () => {
    expect(move("700", "100", "370", "50")).toEqual(["50.00", "0.00"]);
  });

  it("1,070 LYD that cost $150, exchanged for $146.58, loses $3.42", () => {
    expect(move("1070", "150", "-1070", "-146.58")).toEqual(["-150.00", "-3.42"]);
  });

  it("730 LYD of rent worth $100 takes $104.29 of cost out: a $4.29 loss", () => {
    expect(move("1400", "200", "-730", "-100")).toEqual(["-104.29", "-4.29"]);
  });

  it("a rate that moved the other way is a gain", () => {
    expect(move("1000", "100", "-500", "-60")).toEqual(["-50.00", "10.00"]);
  });

  it("emptying in pieces leaves nothing behind", () => {
    let balance = d(100);
    let worth = d("14.29");
    for (const out of ["-33.33", "-33.33", "-33.34"]) {
      const r = moveWorth({ balance, worth, amountDelta: d(out), valueDelta: d("-4.70") });
      balance = balance.plus(out);
      worth = worth.plus(r.worthDelta);
    }
    expect([balance.toFixed(2), worth.toFixed(2)]).toEqual(["0.00", "0.00"]);
  });

  it("going overdrawn: the average for what was there, the day's rate for the rest", () => {
    // 100 held at $20, 300 leaves worth $30: $20 of cost, then 200 more at $20.
    expect(move("100", "20", "-300", "-30")).toEqual(["-40.00", "-10.00"]);
  });

  it("going further overdrawn is at the day's rate", () => {
    expect(move("-200", "-20", "-100", "-15")).toEqual(["-15.00", "0.00"]);
  });

  it("repaying an overdraft takes its average, and the rest is new money", () => {
    // −200 that cost −$20; 300 comes in worth $60.
    expect(move("-200", "-20", "300", "60")).toEqual(["40.00", "-20.00"]);
  });
});
