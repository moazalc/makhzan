import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { splitLateLanded, type LateProduct } from "@/lib/landed-late";

const D = (v: string | number) => new Prisma.Decimal(v);
const prod = (o: Partial<{ received: number; stock: number; n: number; avg: string | null }> = {}): LateProduct => ({
  productId: "A",
  received: D(o.received ?? 10),
  stock: D(o.stock ?? 4),
  netUnitMain: D(o.n ?? 50),
  costPriceMain: o.avg === null ? null : D(o.avg ?? 60),
});
const run = (products: LateProduct[], deltaMain = 100, fullyReceived = false) =>
  splitLateLanded({ deltaMain: D(deltaMain), subtotalMain: D(1000), products, fullyReceived });

describe("splitLateLanded", () => {
  it("splits on hand and sold oldest first", () => {
    const l = run([prod()]).lines[0];
    expect(l.shareMain.toFixed(2)).toBe("50.00");
    expect(l.onHandQty.toString()).toBe("4");
    expect(l.stockMain.toFixed(2)).toBe("20.00");
    expect(l.cogsMain.toFixed(2)).toBe("30.00");
    expect(l.avgBeforeMain!.toFixed(6)).toBe("60.000000");
    expect(l.avgAfterMain!.toFixed(6)).toBe("65.000000");
  });

  it("all to cogs when sold out", () => {
    const l = run([prod({ stock: 0 })]).lines[0];
    expect(l.stockMain.toFixed(2)).toBe("0.00");
    expect(l.cogsMain.toFixed(2)).toBe("50.00");
    expect(l.avgAfterMain!.toFixed(6)).toBe("60.000000");
  });

  it("later stock spreads the share", () => {
    const l = run([prod({ stock: 25 })]).lines[0];
    expect(l.onHandQty.toString()).toBe("10");
    expect(l.stockMain.toFixed(2)).toBe("50.00");
    expect(l.cogsMain.toFixed(2)).toBe("0.00");
    expect(l.avgAfterMain!.toFixed(6)).toBe("62.000000");
  });

  it("null average sends the share to cogs", () => {
    const l = run([prod({ avg: null })]).lines[0];
    expect(l.stockMain.toFixed(2)).toBe("0.00");
    expect(l.cogsMain.toFixed(2)).toBe("50.00");
    expect(l.avgAfterMain).toBeNull();
  });

  it("negative delta is capped at zero average", () => {
    const l = run([prod({ stock: 1, avg: "5" })], -100).lines[0];
    expect(l.shareMain.toFixed(2)).toBe("-50.00");
    expect(l.stockMain.toFixed(2)).toBe("-5.00");
    expect(l.cogsMain.toFixed(2)).toBe("-45.00");
    expect(l.avgAfterMain!.toFixed(6)).toBe("0.000000");
  });

  it("negative delta cap bites when the average would go below zero", () => {
    const l = run([prod({ stock: 5, avg: "2" })], -100).lines[0];
    expect(l.shareMain.toFixed(2)).toBe("-50.00");
    expect(l.stockMain.toFixed(2)).toBe("-10.00");
    expect(l.cogsMain.toFixed(2)).toBe("-40.00");
    expect(l.avgAfterMain!.toFixed(6)).toBe("0.000000");
  });

  it("negative stock counts as nothing on hand", () => {
    const l = run([prod({ stock: -3 })]).lines[0];
    expect(l.onHandQty.toString()).toBe("0");
    expect(l.cogsMain.toFixed(2)).toBe("50.00");
  });

  it("remainder only when fully received", () => {
    const part = run([prod()], 100, false);
    expect(part.remainderMain.toFixed(2)).toBe("0.00");
    expect(part.transitMain.toFixed(2)).toBe("50.00");
    const full = run([prod()], 100, true);
    expect(full.remainderMain.toFixed(2)).toBe("50.00");
    expect(full.transitMain.toFixed(2)).toBe("100.00");
    expect(full.fullyReceived).toBe(true);
  });

  it("negative cap rounds down so the average never goes below zero", () => {
    const r = splitLateLanded({
      deltaMain: D(-100),
      subtotalMain: D(300),
      products: [prod({ received: 3, stock: 3, n: 100, avg: "2.001667" })],
      fullyReceived: false,
    });
    const l = r.lines[0];
    expect(l.shareMain.toFixed(2)).toBe("-100.00");
    expect(l.stockMain.toFixed(2)).toBe("-6.00");
    expect(l.cogsMain.toFixed(2)).toBe("-94.00");
    expect(l.avgAfterMain!.toFixed(6)).toBe("0.001667");
  });
});
