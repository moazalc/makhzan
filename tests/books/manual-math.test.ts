import { describe, expect, it } from "vitest";
import { entryTotals, lineMain, type ManualLine } from "@/modules/books/manual-math";

const line = (side: "DEBIT" | "CREDIT", amount: string, currency: "USD" | "LYD" | "AED" = "USD", rate = "1"): ManualLine => ({
  accountId: "a",
  side,
  amount,
  currency,
  rate,
});

describe("manual entry math", () => {
  it("USD line ignores the rate", () => {
    expect(lineMain({ amount: "100", currency: "USD", rate: "7" }, "USD")?.toFixed(2)).toBe("100.00");
  });

  it("LYD line divides by the rate to the cent", () => {
    expect(lineMain({ amount: "3000", currency: "LYD", rate: "6.5" }, "USD")?.toFixed(2)).toBe("461.54");
  });

  it("is null for a missing or non-positive amount or rate", () => {
    expect(lineMain({ amount: "", currency: "USD", rate: "1" }, "USD")).toBeNull();
    expect(lineMain({ amount: "0", currency: "USD", rate: "1" }, "USD")).toBeNull();
    expect(lineMain({ amount: "10", currency: "LYD", rate: "" }, "USD")).toBeNull();
    expect(lineMain({ amount: "10", currency: "LYD", rate: "0" }, "USD")).toBeNull();
    expect(lineMain({ amount: "abc", currency: "USD", rate: "1" }, "USD")).toBeNull();
  });

  it("is null when the line rounds to zero cents", () => {
    expect(lineMain({ amount: "0.01", currency: "LYD", rate: "6.5" }, "USD")).toBeNull();
  });

  it("balanced allows a rounding cent", () => {
    const t = entryTotals([
      line("DEBIT", "1000", "LYD", "6.5"),
      line("DEBIT", "1000", "LYD", "6.5"),
      line("DEBIT", "1000", "LYD", "6.5"),
      line("CREDIT", "3000", "LYD", "6.5"),
    ], "USD");
    expect(t.gap.abs().toFixed(2)).toBe("0.01");
    expect(t.balanced).toBe(true);
    expect(entryTotals([line("DEBIT", "100"), line("CREDIT", "90")], "USD").balanced).toBe(false);
  });

  it("is not balanced with an invalid line, one line, or one side only", () => {
    expect(entryTotals([line("DEBIT", "100"), line("CREDIT", "")], "USD").balanced).toBe(false);
    expect(entryTotals([line("DEBIT", "100")], "USD").balanced).toBe(false);
    expect(entryTotals([line("DEBIT", "50"), line("DEBIT", "50")], "USD").balanced).toBe(false);
  });
});
