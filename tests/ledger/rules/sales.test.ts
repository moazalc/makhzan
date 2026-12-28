import { perMain } from "../../helpers/rates";
import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { expectBalanced } from "../../helpers/ledger";
import { deliverSale, giveDiscount, issueSaleInvoice, type SaleInvoiceFacts } from "@/lib/ledger/rules/sales";
import { RuleError } from "@/lib/ledger/rules/types";

const D = (v: string | number) => new Prisma.Decimal(v);
const date = new Date("2026-12-05T10:00:00Z");

const base: SaleInvoiceFacts = {
  invoiceId: "inv1", date, customerId: "c1", currency: "USD", rateToMain: D(1),
  total: D(1000), subtotalMain: D(1000), taxTotalMain: D(0), totalMain: D(1000), bankRateDiffMain: null,
};

const find = (e: ReturnType<typeof issueSaleInvoice>, key: string, side: string) =>
  e.lines.find((l) => "system" in l.account && l.account.system === key && l.side === side);

describe("sale rules", () => {
  it("a USD invoice books receivables and sales", () => {
    const e = issueSaleInvoice(base);
    expectBalanced(e);
    expect(e.lines).toHaveLength(2);
    const dr = find(e, "receivables", "debit")!;
    expect(dr.usd.toFixed(2)).toBe("1000.00");
    expect(dr.amount.toFixed(2)).toBe("1000.00");
    expect(dr.currency).toBe("USD");
    expect(dr.rate.toString()).toBe("1");
    expect(dr.counterpartyId).toBe("c1");
    expect(find(e, "sales", "credit")!.usd.toFixed(2)).toBe("1000.00");
    expect(e.sourceType).toBe("INVOICE");
    expect(e.sourceId).toBe("inv1");
  });

  it("a bank-priced counter invoice splits the gap out of sales", () => {
    const e = issueSaleInvoice({
      ...base, currency: "LYD", rateToMain: perMain(7), total: D(7500),
      subtotalMain: D("1071.43"), totalMain: D("1071.43"), bankRateDiffMain: D("71.43"),
    });
    expectBalanced(e);
    const dr = find(e, "receivables", "debit")!;
    expect(dr.usd.toFixed(2)).toBe("1071.43");
    expect(dr.amount.toFixed(2)).toBe("7500.00");
    expect(dr.currency).toBe("LYD");
    expect(dr.rate.toString()).toBe("7");
    expect(find(e, "sales", "credit")!.usd.toFixed(2)).toBe("1000.00");
    expect(find(e, "bankRateDifference", "credit")!.usd.toFixed(2)).toBe("71.43");
  });

  it("tax goes to the tax account", () => {
    const e = issueSaleInvoice({ ...base, total: D(105), subtotalMain: D(100), taxTotalMain: D(5), totalMain: D(105) });
    expectBalanced(e);
    expect(find(e, "receivables", "debit")!.usd.toFixed(2)).toBe("105.00");
    expect(find(e, "sales", "credit")!.usd.toFixed(2)).toBe("100.00");
    expect(find(e, "tax", "credit")!.usd.toFixed(2)).toBe("5.00");
  });

  it("an invoice with no USD total is refused", () => {
    try {
      issueSaleInvoice({ ...base, totalMain: null });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(RuleError);
      expect((e as RuleError).code).toBe("MISSING_USD");
    }
  });

  it("a total that is not subtotal plus tax is refused", () => {
    expect(() => issueSaleInvoice({ ...base, totalMain: D("1000.01") })).toThrowError(
      expect.objectContaining({ code: "INVALID_FACTS" }),
    );
  });

  it("delivery books cost of goods sold per product", () => {
    const e = deliverSale({
      deliveryId: "d1", date,
      lines: [
        { productId: "p1", quantity: D(3), unitCostMain: D("12.345678") },
        { productId: "p2", quantity: D(2), unitCostMain: D(10) },
      ],
    });
    expectBalanced(e);
    expect(e.sourceType).toBe("DELIVERY");
    const pick = (key: string, side: string, p: string) =>
      e.lines.find((l) => "system" in l.account && l.account.system === key && l.side === side && l.productId === p)!;
    expect(pick("cogs", "debit", "p1").usd.toFixed(2)).toBe("37.04");
    expect(pick("cogs", "debit", "p2").usd.toFixed(2)).toBe("20.00");
    expect(pick("stock", "credit", "p1").usd.toFixed(2)).toBe("37.04");
    expect(pick("stock", "credit", "p2").usd.toFixed(2)).toBe("20.00");
    expect(e.lines).toHaveLength(4);
  });

  it("a delivery line with no cost is refused", () => {
    try {
      deliverSale({ deliveryId: "d1", date, lines: [{ productId: "p1", quantity: D(1), unitCostMain: null }] });
      expect.unreachable();
    } catch (e) {
      expect((e as RuleError).code).toBe("MISSING_COST");
    }
  });

  it("a discount reduces receivables", () => {
    const e = giveDiscount({
      discountId: "x1", date, customerId: "c1", amount: D(350), amountMain: D(50),
      invoiceCurrency: "LYD", invoiceRateToMain: perMain(7),
    });
    expectBalanced(e);
    expect(e.sourceType).toBe("INVOICE_DISCOUNT");
    expect(find(e, "salesDiscounts", "debit")!.usd.toFixed(2)).toBe("50.00");
    const cr = find(e, "receivables", "credit")!;
    expect(cr.usd.toFixed(2)).toBe("50.00");
    expect(cr.amount.toFixed(2)).toBe("350.00");
    expect(cr.currency).toBe("LYD");
    expect(cr.rate.toString()).toBe("7");
    expect(cr.counterpartyId).toBe("c1");
  });
});
