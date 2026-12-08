import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { splitLateLanded, type LateProduct } from "@/lib/landed-late";

const D = (v: string | number) => new Prisma.Decimal(v);
const prod = (o: Partial<{ received: number; stock: number; n: number; avg: string | null }> = {}): LateProduct => ({
  productId: "A",
  received: D(o.received ?? 10),
  stock: D(o.stock ?? 4),
  netUnitUsd: D(o.n ?? 50),
  costPriceUsd: o.avg === null ? null : D(o.avg ?? 60),
});
const run = (products: LateProduct[], deltaUsd = 100, fullyReceived = false) =>
  splitLateLanded({ deltaUsd: D(deltaUsd), subtotalUsd: D(1000), products, fullyReceived });

describe("splitLateLanded", () => {
  it("splits on hand and sold oldest first", () => {
    const l = run([prod()]).lines[0];
    expect(l.shareUsd.toFixed(2)).toBe("50.00");
    expect(l.onHandQty.toString()).toBe("4");
    expect(l.stockUsd.toFixed(2)).toBe("20.00");
    expect(l.cogsUsd.toFixed(2)).toBe("30.00");
    expect(l.avgBeforeUsd!.toFixed(6)).toBe("60.000000");
    expect(l.avgAfterUsd!.toFixed(6)).toBe("65.000000");
  });

  it("all to cogs when sold out", () => {
    const l = run([prod({ stock: 0 })]).lines[0];
    expect(l.stockUsd.toFixed(2)).toBe("0.00");
    expect(l.cogsUsd.toFixed(2)).toBe("50.00");
    expect(l.avgAfterUsd!.toFixed(6)).toBe("60.000000");
  });

  it("later stock spreads the share", () => {
    const l = run([prod({ stock: 25 })]).lines[0];
    expect(l.onHandQty.toString()).toBe("10");
    expect(l.stockUsd.toFixed(2)).toBe("50.00");
    expect(l.cogsUsd.toFixed(2)).toBe("0.00");
    expect(l.avgAfterUsd!.toFixed(6)).toBe("62.000000");
  });

  it("null average sends the share to cogs", () => {
    const l = run([prod({ avg: null })]).lines[0];
    expect(l.stockUsd.toFixed(2)).toBe("0.00");
    expect(l.cogsUsd.toFixed(2)).toBe("50.00");
    expect(l.avgAfterUsd).toBeNull();
  });

  it("negative delta is capped at zero average", () => {
    const l = run([prod({ stock: 1, avg: "5" })], -100).lines[0];
    expect(l.shareUsd.toFixed(2)).toBe("-50.00");
    expect(l.stockUsd.toFixed(2)).toBe("-5.00");
    expect(l.cogsUsd.toFixed(2)).toBe("-45.00");
    expect(l.avgAfterUsd!.toFixed(6)).toBe("0.000000");
  });

  it("negative delta cap bites when the average would go below zero", () => {
    const l = run([prod({ stock: 5, avg: "2" })], -100).lines[0];
    expect(l.shareUsd.toFixed(2)).toBe("-50.00");
    expect(l.stockUsd.toFixed(2)).toBe("-10.00");
    expect(l.cogsUsd.toFixed(2)).toBe("-40.00");
    expect(l.avgAfterUsd!.toFixed(6)).toBe("0.000000");
  });

  it("negative stock counts as nothing on hand", () => {
    const l = run([prod({ stock: -3 })]).lines[0];
    expect(l.onHandQty.toString()).toBe("0");
    expect(l.cogsUsd.toFixed(2)).toBe("50.00");
  });

  it("remainder only when fully received", () => {
    const part = run([prod()], 100, false);
    expect(part.remainderUsd.toFixed(2)).toBe("0.00");
    expect(part.transitUsd.toFixed(2)).toBe("50.00");
    const full = run([prod()], 100, true);
    expect(full.remainderUsd.toFixed(2)).toBe("50.00");
    expect(full.transitUsd.toFixed(2)).toBe("100.00");
    expect(full.fullyReceived).toBe(true);
  });

  it("negative cap rounds down so the average never goes below zero", () => {
    const r = splitLateLanded({
      deltaUsd: D(-100),
      subtotalUsd: D(300),
      products: [prod({ received: 3, stock: 3, n: 100, avg: "2.001667" })],
      fullyReceived: false,
    });
    const l = r.lines[0];
    expect(l.shareUsd.toFixed(2)).toBe("-100.00");
    expect(l.stockUsd.toFixed(2)).toBe("-6.00");
    expect(l.cogsUsd.toFixed(2)).toBe("-94.00");
    expect(l.avgAfterUsd!.toFixed(6)).toBe("0.001667");
  });
});
