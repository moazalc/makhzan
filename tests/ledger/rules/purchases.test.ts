import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../../helpers/db";
import { expectBalanced } from "../../helpers/ledger";
import {
  adjustLandedCost, enterLandedCost, landedCostPayment, landedShareMain, receiveGoods, splitPurchaseSubtotal,
  validateVendorInvoice, TRANSIT_ROUNDING_LIMIT_USD,
  type LandedCostPaymentFacts, type VendorInvoiceFacts,
} from "@/lib/ledger/rules/purchases";
import { postRule } from "@/lib/ledger/rules/post-rule";
import { activeEntryFor, reverseJournal } from "@/lib/ledger/reverse";
import { RuleError, type RuleEntry } from "@/lib/ledger/rules/types";

beforeEach(resetDb);

const D = (v: string | number) => new Prisma.Decimal(v);
const date = new Date("2026-12-05T10:00:00Z");
const find = (e: RuleEntry, key: string, side: string) =>
  e.lines.filter((l) => ("system" in l.account ? l.account.system === key : key === "cash") && l.side === side);
const one = (e: RuleEntry, key: string, side: string) => {
  const r = find(e, key, side);
  expect(r).toHaveLength(1);
  return r[0];
};
const refusal = (fn: () => unknown, code: string) => {
  try { fn(); } catch (e) {
    expect(e).toBeInstanceOf(RuleError);
    expect((e as RuleError).code).toBe(code);
    return;
  }
  throw new Error("expected a RuleError");
};

const mixed = [{ productId: "p1", lineSubtotal: D(900) }, { productId: null, lineSubtotal: D(100) }];
const inv = (o: Partial<VendorInvoiceFacts> = {}): VendorInvoiceFacts => ({
  invoiceId: "i1", date, vendorId: "v1", currency: "USD", exchangeRate: D(1), usdRate: null,
  total: D(1000), subtotalMain: D(1000), taxTotalMain: D(0), totalMain: D(1000), lines: mixed, ...o,
});

describe("vendor invoice", () => {
  it("splitPurchaseSubtotal shares by line subtotal", () => {
    const s = splitPurchaseSubtotal(D(1000), mixed);
    expect(s.goodsMain.toFixed(2)).toBe("900.00");
    expect(s.otherMain.toFixed(2)).toBe("100.00");
    const z = splitPurchaseSubtotal(D(1000), mixed.map((l) => ({ ...l, lineSubtotal: D(0) })));
    expect(z.goodsMain.toFixed(2)).toBe("1000.00");
    expect(z.otherMain.toFixed(2)).toBe("0.00");
  });

  it("a vendor invoice puts goods in transit", () => {
    const e = validateVendorInvoice(inv());
    expectBalanced(e);
    expect(e.sourceType).toBe("INVOICE");
    expect(one(e, "goodsInTransit", "debit").usd.toFixed(2)).toBe("900.00");
    expect(one(e, "cogs", "debit").usd.toFixed(2)).toBe("100.00");
    const p = one(e, "payables", "credit");
    expect(p.usd.toFixed(2)).toBe("1000.00");
    expect(p.counterpartyId).toBe("v1");
    expect(e.lines).toHaveLength(3);
  });

  it("tax goes to the tax account", () => {
    const e = validateVendorInvoice(inv({ total: D(1100), subtotalMain: D(1000), taxTotalMain: D(100), totalMain: D(1100) }));
    expectBalanced(e);
    expect(one(e, "tax", "debit").usd.toFixed(2)).toBe("100.00");
    expect(one(e, "payables", "credit").usd.toFixed(2)).toBe("1100.00");
  });

  it("a vendor invoice in dinars carries its rate", () => {
    const e = validateVendorInvoice(inv({
      currency: "LYD", usdRate: D(7), total: D(7000), totalMain: D(1000),
      lines: [{ productId: "p1", lineSubtotal: D(7000) }],
    }));
    expectBalanced(e);
    const p = one(e, "payables", "credit");
    expect(p.usd.toFixed(2)).toBe("1000.00");
    expect(p.amount.toFixed(2)).toBe("7000.00");
    expect(p.currency).toBe("LYD");
    expect(p.rate.toString()).toBe("7");
  });

  it("a vendor invoice with no USD total is refused", () => {
    refusal(() => validateVendorInvoice(inv({ totalMain: null })), "MISSING_USD");
  });

  it("a vendor invoice whose total is not subtotal plus tax is refused", () => {
    refusal(() => validateVendorInvoice(inv({ totalMain: D("1000.40") })), "INVALID_FACTS");
  });
});

describe("receipt", () => {
  const rl = (productId: string, q: number, c: string | null) => ({ productId, quantity: D(q), unitCostMain: c === null ? null : D(c) });

  it("a receipt moves goods from transit to stock", () => {
    const e = receiveGoods({ receiptId: "r1", date, lines: [rl("p1", 10, "99.999999"), rl("p2", 1, "5")] });
    expectBalanced(e);
    expect(e.sourceType).toBe("RECEIPT");
    const stock = find(e, "stock", "debit");
    expect(stock.map((l) => [l.productId, l.usd.toFixed(2)])).toEqual([["p1", "1000.00"], ["p2", "5.00"]]);
    expect(one(e, "goodsInTransit", "credit").usd.toFixed(2)).toBe("1005.00");
  });

  it("the final receipt sends cents to rounding", () => {
    const e = receiveGoods({ receiptId: "r1", date, lines: [rl("p1", 10, "100")], transitLeftMain: D("1000.03") });
    expectBalanced(e);
    expect(one(e, "goodsInTransit", "credit").usd.toFixed(2)).toBe("1000.03");
    expect(one(e, "stock", "debit").usd.toFixed(2)).toBe("1000.00");
    expect(one(e, "rounding", "debit").usd.toFixed(2)).toBe("0.03");
  });

  it("a leftover of exactly the limit is still rounding", () => {
    const e = receiveGoods({
      receiptId: "r1", date, lines: [rl("p1", 10, "100")],
      transitLeftMain: D(1000).plus(TRANSIT_ROUNDING_LIMIT_USD),
    });
    expectBalanced(e);
    expect(one(e, "rounding", "debit").usd.toFixed(2)).toBe("1.00");
  });

  it("transit short of the stock value credits the difference", () => {
    const e = receiveGoods({ receiptId: "r1", date, lines: [rl("p1", 10, "100")], transitLeftMain: D("999.98") });
    expectBalanced(e);
    expect(one(e, "rounding", "credit").usd.toFixed(2)).toBe("0.02");
  });

  it("a large leftover goes to stock differences", () => {
    const e = receiveGoods({ receiptId: "r1", date, lines: [rl("p1", 10, "100")], transitLeftMain: D(1500) });
    expectBalanced(e);
    expect(one(e, "stockDifferences", "debit").usd.toFixed(2)).toBe("500.00");
    expect(find(e, "rounding", "debit")).toHaveLength(0);
    expect(one(e, "goodsInTransit", "credit").usd.toFixed(2)).toBe("1500.00");
  });

  it("a receipt line with no cost is refused", () => {
    refusal(() => receiveGoods({ receiptId: "r1", date, lines: [rl("p1", 1, null)] }), "MISSING_COST");
  });

  it("the final receipt handles transit below the receipt value", () => {
    const e = receiveGoods({ receiptId: "r1", date, lines: [rl("p1", 10, "100")], transitLeftMain: D("999.50") });
    expectBalanced(e);
    expect(one(e, "stock", "debit").usd.toFixed(2)).toBe("1000.00");
    expect(one(e, "goodsInTransit", "credit").usd.toFixed(2)).toBe("999.50");
    expect(one(e, "rounding", "credit").usd.toFixed(2)).toBe("0.50");
  });
});

const lcLines = [
  { amount: D(300), currency: "USD" as const, exchangeRate: D(1), usdRate: null, amountMain: D(300) },
  { amount: D(2100), currency: "LYD" as const, exchangeRate: D(1), usdRate: D(7), amountMain: D(300) },
];

describe("landed costs", () => {
  it("a landed cost goes into transit", () => {
    const e = enterLandedCost({ landedCostId: "l1", date, lines: lcLines });
    expectBalanced(e);
    expect(e.sourceType).toBe("LANDED_COST");
    expect(one(e, "goodsInTransit", "debit").usd.toFixed(2)).toBe("600.00");
    const cr = find(e, "landedCostsToPay", "credit");
    expect(cr.map((l) => [l.usd.toFixed(2), l.amount.toFixed(2), l.currency, l.rate.toString()])).toEqual([
      ["300.00", "300.00", "USD", "1"],
      ["300.00", "2100.00", "LYD", "7"],
    ]);
  });

  it("a landed cost line with no USD figure is refused", () => {
    refusal(() => enterLandedCost({ landedCostId: "l1", date, lines: [{ ...lcLines[0], amountMain: null }] }), "MISSING_USD");
  });

  it("landedShareMain adds up across instalments", () => {
    const share = (paidBefore: number) =>
      landedShareMain({ lineAmount: D(3), lineAmountMain: D(100), paidBefore: D(paidBefore), paying: D(1) }).toFixed(2);
    expect([share(0), share(1), share(2)]).toEqual(["33.33", "33.34", "33.33"]);
  });

  it("landedShareMain is 0 once the line is paid and caps an overshoot", () => {
    const share = (paidBefore: number, paying: number) =>
      landedShareMain({ lineAmount: D(3), lineAmountMain: D(100), paidBefore: D(paidBefore), paying: D(paying) }).toFixed(2);
    expect(share(3, 1)).toBe("0.00");
    expect(share(4, 1)).toBe("0.00");
    expect(share(2, 5)).toBe("33.33");
  });

  const pay = (o: Partial<LandedCostPaymentFacts> = {}): LandedCostPaymentFacts => ({
    paymentId: "lp1", date, lineAmount: D(2100), lineCurrency: "LYD", lineExchangeRate: D(1), lineUsdRate: D(7),
    bookedMain: D("300.00"), amountMain: D("291.67"),
    paidFrom: { method: "CASH", bankAccountId: "b1", currency: "LYD", amount: D(2100), exchangeRate: D(1), usdRate: D("7.2") },
    ...o,
  });

  it("paying a landed cost later books realised FX", () => {
    const e = landedCostPayment(pay());
    expectBalanced(e);
    expect(e.sourceType).toBe("LANDED_COST_PAYMENT");
    const dr = one(e, "landedCostsToPay", "debit");
    expect(dr.usd.toFixed(2)).toBe("300.00");
    expect(dr.amount.toFixed(2)).toBe("2100.00");
    expect(dr.rate.toString()).toBe("7");
    const cash = one(e, "cash", "credit");
    expect(cash.usd.toFixed(2)).toBe("291.67");
    expect(cash.amount.toFixed(2)).toBe("2100.00");
    expect(cash.rate.toString()).toBe("7.2");
    expect(cash.bankAccountId).toBe("b1");
    expect(one(e, "realisedFx", "credit").usd.toFixed(2)).toBe("8.33");
  });

  it("a part payment clears exactly the stored slice in the line currency", () => {
    const e = landedCostPayment(pay({
      lineAmount: D(1000), bookedMain: D("142.86"), amountMain: D("142.86"),
      paidFrom: { method: "CASH", bankAccountId: "b1", currency: "LYD", amount: D(1000), exchangeRate: D(1), usdRate: D(7) },
    }));
    expectBalanced(e);
    const dr = one(e, "landedCostsToPay", "debit");
    expect(dr.usd.toFixed(2)).toBe("142.86");
    expect(dr.amount.toString()).toBe("1000");
    expect(dr.currency).toBe("LYD");
    expect(find(e, "realisedFx", "credit")).toHaveLength(0);
  });

  it("paying dearer than booked is a realised FX loss", () => {
    const e = landedCostPayment(pay({ amountMain: D("310.00") }));
    expectBalanced(e);
    expect(one(e, "realisedFx", "debit").usd.toFixed(2)).toBe("10.00");
  });

  it("a landed cost fronted by the vendor moves to payables", () => {
    const e = landedCostPayment(pay({
      lineAmount: D(300), lineCurrency: "USD", lineExchangeRate: D(1), lineUsdRate: null,
      bookedMain: D(300), amountMain: D(300),
      paidFrom: { method: "VENDOR", vendorId: "v1", currency: "USD", amount: D(300), exchangeRate: D(1), usdRate: null },
    }));
    expectBalanced(e);
    expect(one(e, "landedCostsToPay", "debit").usd.toFixed(2)).toBe("300.00");
    const p = one(e, "payables", "credit");
    expect(p.usd.toFixed(2)).toBe("300.00");
    expect(p.counterpartyId).toBe("v1");
    expect(e.lines).toHaveLength(2);
  });

  it("a landed cost payment with no USD figure is refused", () => {
    refusal(() => landedCostPayment(pay({ amountMain: null })), "MISSING_USD");
  });

  it("edit a landed cost: reverse then repost", async () => {
    const first = enterLandedCost({ landedCostId: "lc-edit", date, lines: lcLines });
    expectBalanced(first);
    const p1 = await prisma.$transaction((tx) => postRule(tx, first));

    const edited = enterLandedCost({
      landedCostId: "lc-edit", date,
      lines: [{ amount: D(450), currency: "USD", exchangeRate: D(1), usdRate: null, amountMain: D(450) }],
    });
    expectBalanced(edited);
    const p2 = await prisma.$transaction(async (tx) => {
      const current = await activeEntryFor(tx, "LANDED_COST", "lc-edit");
      expect(current).toBe(p1.id);
      await reverseJournal(tx, { entryId: current!, date, reason: "landed cost edited" });
      return postRule(tx, edited);
    });

    expect(await activeEntryFor(prisma, "LANDED_COST", "lc-edit")).toBe(p2.id);
    const lines = await prisma.journalLine.findMany({
      where: { account: { code: "1310" }, entry: { status: "POSTED" } },
    });
    const net = lines.reduce((s, l) => s.plus(l.debitMain).minus(l.creditMain), new Prisma.Decimal(0));
    expect(net.toFixed(2)).toBe("450.00");
  });

  it("adjustLandedCost books stock, cogs, remainder against transit and balances", () => {
    const facts = (sign: 1 | -1, remainder: string, fullyReceived = true) => {
      const r = D(remainder);
      const lines = [{ productId: "p1", stockMain: D(20).times(sign), cogsMain: D(30).times(sign) }];
      return { adjustmentId: "a1", date, lines, remainderMain: r, fullyReceived, transitMain: fullyReceived ? D(50).times(sign).plus(r) : D(50).times(sign) };
    };
    const pos = adjustLandedCost(facts(1, "0.50"));
    expectBalanced(pos);
    expect(pos.sourceType).toBe("LANDED_COST_ADJUSTMENT");
    const st = one(pos, "stock", "debit");
    expect(st.usd.toFixed(2)).toBe("20.00");
    expect(st.productId).toBe("p1");
    expect(one(pos, "cogs", "debit").usd.toFixed(2)).toBe("30.00");
    expect(one(pos, "rounding", "debit").usd.toFixed(2)).toBe("0.50");
    expect(one(pos, "goodsInTransit", "credit").usd.toFixed(2)).toBe("50.50");
    const neg = adjustLandedCost(facts(-1, "-0.50"));
    expectBalanced(neg);
    expect(one(neg, "stock", "credit").usd.toFixed(2)).toBe("20.00");
    expect(one(neg, "cogs", "credit").usd.toFixed(2)).toBe("30.00");
    expect(one(neg, "rounding", "credit").usd.toFixed(2)).toBe("0.50");
    expect(one(neg, "goodsInTransit", "debit").usd.toFixed(2)).toBe("50.50");
    const big = adjustLandedCost(facts(1, "25"));
    expectBalanced(big);
    expect(one(big, "stockDifferences", "debit").usd.toFixed(2)).toBe("25.00");
    expect(find(big, "rounding", "debit")).toHaveLength(0);
    expect(one(big, "goodsInTransit", "credit").usd.toFixed(2)).toBe("75.00");
    const part = adjustLandedCost(facts(1, "0", false));
    expectBalanced(part);
    expect(part.lines).toHaveLength(3);
  });
});
