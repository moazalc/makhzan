import { describe, expect, it } from "vitest";
import { fiscalYearStart, parseMonthRange } from "@/modules/books/period";

const now = new Date("2026-03-31T23:30:00Z"); // 1 April in Tripoli
const tz = "Africa/Tripoli";

describe("parseMonthRange", () => {
  it("defaults to the fiscal year start..this month in the business timezone", () => {
    expect(parseMonthRange({}, now, tz, 1)).toEqual({ from: "2026-01", to: "2026-04" });
    expect(parseMonthRange({}, now, tz, 7)).toEqual({ from: "2025-07", to: "2026-04" });
  });

  it("takes a valid range as given", () => {
    expect(parseMonthRange({ from: "2025-11", to: "2026-02" }, now, tz, 1)).toEqual({ from: "2025-11", to: "2026-02" });
  });

  it("swaps a reversed range", () => {
    expect(parseMonthRange({ from: "2026-03", to: "2026-01" }, now, tz, 1)).toEqual({ from: "2026-01", to: "2026-03" });
  });

  it("a malformed month falls back to the default", () => {
    expect(parseMonthRange({ from: "2026-13", to: "2026-02" }, now, tz, 1)).toEqual({ from: "2026-01", to: "2026-02" });
    expect(parseMonthRange({ from: ["2026-01"], to: "x" }, now, tz, 1)).toEqual({ from: "2026-01", to: "2026-04" });
  });
});

describe("fiscalYearStart", () => {
  it("finds the month opening the fiscal year", () => {
    expect(fiscalYearStart("2026-03", 7)).toBe("2025-07");
    expect(fiscalYearStart("2026-08", 7)).toBe("2026-07");
    expect(fiscalYearStart("2026-07", 7)).toBe("2026-07");
    expect(fiscalYearStart("2026-03", 1)).toBe("2026-01");
  });
});
