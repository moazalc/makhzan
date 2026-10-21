import { describe, expect, it } from "vitest";
import { orderProfit } from "@/modules/invoices/order-profit";

// The potential profit shown while an order is written.

const line = (quantity: string, unitPrice: string, discountPct = "0") => ({ quantity, unitPrice, discountPct });

describe("orderProfit", () => {
  it("is net revenue less quantity x average cost", () => {
    const p = orderProfit([line("2", "100"), line("1", "50")], 0, (i) => [60, 20][i]);
    expect(p.revenue).toBe(250);
    expect(p.cost).toBe(140);
    expect(p.profit).toBe(110);
    expect(p.marginPct).toBeCloseTo(44);
  });

  it("takes the line and document discounts off the revenue, not the cost", () => {
    const p = orderProfit([line("1", "200", "10")], 50, () => 50);
    expect(p.revenue).toBeCloseTo(90);
    expect(p.profit).toBeCloseTo(40);
  });

  it("leaves a line with no cost out of both sides and counts it", () => {
    const p = orderProfit([line("1", "100"), line("1", "999")], 0, (i) => (i === 0 ? 70 : null));
    expect(p.revenue).toBe(100);
    expect(p.profit).toBe(30);
    expect(p.uncosted).toBe(1);
  });

  it("has no margin when nothing is costed", () => {
    const p = orderProfit([line("1", "100")], 0, () => 0);
    expect(p.marginPct).toBeNull();
    expect(p.uncosted).toBe(1);
  });

  it("can be a loss", () => {
    expect(orderProfit([line("1", "40")], 0, () => 50).profit).toBe(-10);
  });
});
