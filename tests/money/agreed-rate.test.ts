import { describe, expect, it } from "vitest";
import { agreedRate } from "@/lib/cross-rate";

describe("the rate two amounts were exchanged at", () => {
  it.each([
    [690, 93.24, 1 / 7.4],
    [93.24, 689.98, 7.4],
    [100, 690, 6.9],
    [700, 100, 1 / 7],
    [745, 100, 1 / 7.45],
    [100, 727.5, 7.275],
  ])("%d for %d", (from, to, rate) => {
    expect(agreedRate(from, to)).toBeCloseTo(rate, 9);
  });

  it("always gives back the amounts", () => {
    for (let i = 1; i < 400; i++) {
      const from = Math.round(i * 137.31 * 100) / 100;
      const to = Math.round((from / (6 + (i % 23) / 9)) * 100) / 100;
      expect(Math.abs(from * agreedRate(from, to) - to)).toBeLessThan(0.0051);
    }
  });
});
