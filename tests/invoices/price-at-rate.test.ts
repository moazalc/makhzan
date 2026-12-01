import { describe, expect, it } from "vitest";
import { priceAtRate } from "@/modules/invoices/price-at-rate";

// The counter screen and the counter service both price a USD part in dinars
// with this, so the server can recognise a bank-priced line to the cent.
describe("priceAtRate", () => {
  it("multiplies exactly and rounds half away from zero", () => {
    expect(priceAtRate("100", "7.5")).toBe("750.00");
    expect(priceAtRate("90", "7.5")).toBe("675.00");
    expect(priceAtRate("14.35", "7.5")).toBe("107.63");
    // Float arithmetic says 10.58 here; the exact product is 10.585.
    expect((1.45 * 7.3).toFixed(2)).toBe("10.58");
    expect(priceAtRate("1.45", "7.3")).toBe("10.59");
    expect(priceAtRate("1.2", "4.836325")).toBe("5.80");
    expect(priceAtRate("0.01", "0.4")).toBe("0.00");
    expect(priceAtRate("0", "7.5")).toBe("0.00");
  });

  it("refuses what is not a number", () => {
    expect(priceAtRate("", "7.5")).toBeNull();
    expect(priceAtRate("abc", "7.5")).toBeNull();
    expect(priceAtRate("10", "7,5")).toBeNull();
  });
});
