import { describe, expect, it } from "vitest";
import { returnLineTotal } from "@/lib/return-amounts";

// The return screen previews each line's amount in the browser; the server
// books it with `lineAmounts`. These are the cases where a preview that skips a
// step (the document discount was the one that bit) disagrees with the books.
describe("returnLineTotal", () => {
  it("applies the invoice's document-wide discount, like the server", () => {
    // 2 × 320 at 5% off the document = 608, not 640.
    expect(returnLineTotal(2, "320", "0", "0", "5")).toBe(608);
  });

  it("stacks line discount, document discount, then tax on the net", () => {
    // 3 × 40 = 120 → −10% = 108 → −5% = 102.60 → +15% tax 15.39 = 117.99
    expect(returnLineTotal(3, "40", "10", "15", "5")).toBe(117.99);
  });

  it("rounds the net and the tax to cents separately, as the books do", () => {
    // net 1 × 0.333 = 0.33 (rounded), tax 50% of 0.33 = 0.165 → 0.17
    expect(returnLineTotal(1, "0.333", "0", "50", "0")).toBe(0.5);
  });

  it("is zero for no quantity", () => {
    expect(returnLineTotal(0, "99", "0", "15", "5")).toBe(0);
  });
});
