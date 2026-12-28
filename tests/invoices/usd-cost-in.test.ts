import { describe, expect, it } from "vitest";
import { mainCostIn, orderProfit } from "@/modules/invoices/order-profit";

// The builders' suggested cost and profit preview read the DOLLAR cost. They
// used to divide the dinar cost, frozen at old rates, by today's rate: a part
// bought at $100 when the dollar was 5 came back as $71.43 once it was 7.

describe("mainCostIn", () => {
  it("leaves a dollar document's cost alone", () => {
    expect(mainCostIn("100", 1)).toBe(100);
  });

  it("restates it in another currency at the document's rate", () => {
    expect(mainCostIn("100", 7)).toBe(700);
  });

  it("has no answer without a cost or a rate", () => {
    expect(mainCostIn("", 1)).toBeNull();
    expect(mainCostIn("100", null)).toBeNull();
    expect(mainCostIn("100", 0)).toBeNull();
  });

  it("makes the profit preview $20 on a $120 sale of a $100 part", () => {
    const profit = orderProfit([{ quantity: "1", unitPrice: "120", discountPct: "0" }], 0, () => mainCostIn("100", 1));
    expect(profit).toMatchObject({ revenue: 120, cost: 100, profit: 20 });
  });
});
