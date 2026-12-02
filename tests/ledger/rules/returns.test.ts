import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { expectBalanced } from "../../helpers/ledger";
import {
  creditNote,
  creditNoteRefund,
  type CreditNoteFacts,
  type RefundFacts,
} from "@/lib/ledger/rules/returns";
import { RuleError, type RuleEntry } from "@/lib/ledger/rules/types";

const D = (v: string | number) => new Prisma.Decimal(v);
const date = new Date("2026-12-05T10:00:00Z");

const base: CreditNoteFacts = {
  noteId: "cn1", date, direction: "SALE", counterpartyId: "c1",
  currency: "USD", exchangeRate: D(1), usdRate: null,
  total: D(950), creditOpened: D(0),
  subtotalUsd: D(950), taxTotalUsd: D(0), totalUsd: D(950), bankRateDiffUsd: null,
  stockLines: [],
};

const find = (e: RuleEntry, key: string, side: string) =>
  e.lines.find((l) => "system" in l.account && l.account.system === key && l.side === side);

describe("creditNote", () => {
  it("a return on an unpaid invoice reduces receivables", () => {
    const e = creditNote({ ...base, stockLines: [{ productId: "p1", quantity: D(2), unitCostUsd: D(10) }] });
    expectBalanced(e);
    expect(e.sourceType).toBe("CREDIT_NOTE");
    expect(e.sourceId).toBe("cn1");
    expect(find(e, "salesReturns", "debit")!.usd.toFixed(2)).toBe("950.00");
    const rec = find(e, "receivables", "credit")!;
    expect(rec.usd.toFixed(2)).toBe("950.00");
    expect(rec.counterpartyId).toBe("c1");
    expect(find(e, "customerCredit", "credit")).toBeUndefined();
    const stock = find(e, "stock", "debit")!;
    expect(stock.usd.toFixed(2)).toBe("20.00");
    expect(stock.productId).toBe("p1");
    const cogs = find(e, "cogs", "credit")!;
    expect(cogs.usd.toFixed(2)).toBe("20.00");
    expect(cogs.productId).toBe("p1");
  });

  it("a return on a paid invoice credits customer credit", () => {
    const e = creditNote({
      ...base, creditOpened: D(200),
      stockLines: [{ productId: "p1", quantity: D(2), unitCostUsd: D(10) }],
    });
    expectBalanced(e);
    const rec = find(e, "receivables", "credit")!;
    expect(rec.usd.toFixed(2)).toBe("750.00");
    expect(rec.amount.toFixed(2)).toBe("750.00");
    const cc = find(e, "customerCredit", "credit")!;
    expect(cc.usd.toFixed(2)).toBe("200.00");
    expect(cc.amount.toFixed(2)).toBe("200.00");
    expect(cc.currency).toBe("USD");
    expect(cc.counterpartyId).toBe("c1");
  });

  it("a counter return reverses the bank rate gap", () => {
    const e = creditNote({
      ...base, currency: "LYD", usdRate: D(7), total: D(7500), creditOpened: D(7500),
      subtotalUsd: D("1071.43"), totalUsd: D("1071.43"), bankRateDiffUsd: D("71.43"),
    });
    expectBalanced(e);
    expect(find(e, "salesReturns", "debit")!.usd.toFixed(2)).toBe("1000.00");
    expect(find(e, "bankRateDifference", "debit")!.usd.toFixed(2)).toBe("71.43");
    const cc = find(e, "customerCredit", "credit")!;
    expect(cc.usd.toFixed(2)).toBe("1071.43");
    expect(cc.amount.toFixed(2)).toBe("7500.00");
    expect(cc.currency).toBe("LYD");
    expect(cc.rate.toString()).toBe("7");
    expect(find(e, "receivables", "credit")).toBeUndefined();
  });

  it("a sale return books tax back", () => {
    const e = creditNote({ ...base, total: D(1050), subtotalUsd: D(1000), taxTotalUsd: D(50), totalUsd: D(1050) });
    expectBalanced(e);
    expect(find(e, "tax", "debit")!.usd.toFixed(2)).toBe("50.00");
    expect(find(e, "receivables", "credit")!.usd.toFixed(2)).toBe("1050.00");
  });

  it("a purchase return books the cost difference to cost of goods sold", () => {
    const e = creditNote({
      ...base, direction: "PURCHASE", total: D(300), subtotalUsd: D(300), totalUsd: D(300),
      stockLines: [{ productId: "p1", quantity: D(3), unitCostUsd: D(110) }],
    });
    expectBalanced(e);
    const pay = find(e, "payables", "debit")!;
    expect(pay.usd.toFixed(2)).toBe("300.00");
    expect(pay.counterpartyId).toBe("c1");
    const stock = find(e, "stock", "credit")!;
    expect(stock.usd.toFixed(2)).toBe("330.00");
    expect(stock.productId).toBe("p1");
    expect(find(e, "cogs", "debit")!.usd.toFixed(2)).toBe("30.00");
  });

  it("a purchase price credit with no goods back credits cost of goods sold", () => {
    const e = creditNote({ ...base, direction: "PURCHASE", total: D(50), subtotalUsd: D(50), totalUsd: D(50) });
    expectBalanced(e);
    expect(find(e, "payables", "debit")!.usd.toFixed(2)).toBe("50.00");
    expect(find(e, "cogs", "credit")!.usd.toFixed(2)).toBe("50.00");
    expect(find(e, "stock", "credit")).toBeUndefined();
  });

  it("a purchase return on a paid invoice debits receivables for the crossed part", () => {
    const e = creditNote({
      ...base, direction: "PURCHASE", total: D(300), creditOpened: D(100),
      subtotalUsd: D(290), taxTotalUsd: D(10), totalUsd: D(300),
      stockLines: [{ productId: "p1", quantity: D(2), unitCostUsd: D(145) }],
    });
    expectBalanced(e);
    expect(find(e, "payables", "debit")!.usd.toFixed(2)).toBe("200.00");
    expect(find(e, "receivables", "debit")!.usd.toFixed(2)).toBe("100.00");
    expect(find(e, "tax", "credit")!.usd.toFixed(2)).toBe("10.00");
    expect(find(e, "stock", "credit")!.usd.toFixed(2)).toBe("290.00");
    expect(find(e, "cogs", "debit")).toBeUndefined();
  });

  it("a return line with no cost is refused", () => {
    try {
      creditNote({ ...base, stockLines: [{ productId: "p1", quantity: D(2), unitCostUsd: null }] });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(RuleError);
      expect((err as RuleError).code).toBe("MISSING_COST");
    }
  });

  it("a note with no USD total is refused", () => {
    expect(() => creditNote({ ...base, totalUsd: null })).toThrowError(
      expect.objectContaining({ code: "MISSING_USD" }),
    );
  });

  it("a fully crossed note with tax uses the stored total", () => {
    const e = creditNote({
      ...base, currency: "LYD", exchangeRate: D(1), usdRate: D(7), total: D("20.06"), creditOpened: D("20.06"),
      subtotalUsd: D("1.43"), taxTotalUsd: D("1.43"), totalUsd: D("2.86"),
    });
    expectBalanced(e);
    const cc = find(e, "customerCredit", "credit")!;
    expect(cc.usd.toFixed(2)).toBe("2.86");
    expect(cc.amount.toFixed(2)).toBe("20.06");
    expect(find(e, "receivables", "credit")).toBeUndefined();
  });

  it("a credit opened outside the note's total is refused", () => {
    for (const creditOpened of [D(-1), D(951)]) {
      expect(() => creditNote({ ...base, creditOpened })).toThrowError(
        expect.objectContaining({ code: "INVALID_FACTS" }),
      );
    }
  });

  it("a purchase note with a bank rate difference is refused", () => {
    expect(() =>
      creditNote({ ...base, direction: "PURCHASE", bankRateDiffUsd: D(5) }),
    ).toThrowError(expect.objectContaining({ code: "INVALID_FACTS" }));
  });

  it("a total that is not subtotal plus tax is refused, not absorbed by rounding", () => {
    expect(() => creditNote({ ...base, totalUsd: D("950.01") })).toThrowError(
      expect.objectContaining({ code: "INVALID_FACTS" }),
    );
  });
});

const refundBase: RefundFacts = {
  cashTxnId: "tx1", date, direction: "SALE", counterpartyId: "c1", bankAccountId: "acc1", currency: "USD",
  cashAmount: D(-200), cashExchangeRate: D(1), cashUsdRate: null, cashUsd: D(-200),
  creditAmount: D(-200), creditExchangeRate: D(1), creditUsdRate: null, creditUsd: D(-200),
};

describe("creditNoteRefund", () => {
  it("a refund after the rate moved books realised FX", () => {
    const e = creditNoteRefund({
      ...refundBase, currency: "LYD",
      cashAmount: D(-1400), cashUsdRate: D(7.2), cashUsd: D("-194.44"),
      creditAmount: D(-1400), creditUsdRate: D(7), creditUsd: D("-200.00"),
    });
    expectBalanced(e);
    expect(e.sourceType).toBe("CREDIT_NOTE_REFUND");
    expect(e.sourceId).toBe("tx1");
    const cc = find(e, "customerCredit", "debit")!;
    expect(cc.usd.toFixed(2)).toBe("200.00");
    expect(cc.amount.toFixed(2)).toBe("1400.00");
    expect(cc.rate.toString()).toBe("7");
    expect(cc.counterpartyId).toBe("c1");
    const cash = e.lines.find((l) => "cash" in l.account)!;
    expect(cash.side).toBe("credit");
    expect(cash.usd.toFixed(2)).toBe("194.44");
    expect(cash.amount.toFixed(2)).toBe("1400.00");
    expect(cash.rate.toString()).toBe("7.2");
    expect(cash.bankAccountId).toBe("acc1");
    expect(find(e, "realisedFx", "credit")!.usd.toFixed(2)).toBe("5.56");
  });

  it("a vendor refund lands in cash and clears receivables", () => {
    const e = creditNoteRefund({
      ...refundBase, direction: "PURCHASE", cashAmount: D(300), cashUsd: D(300), creditAmount: D(-300), creditUsd: D(-300),
    });
    expectBalanced(e);
    const cash = e.lines.find((l) => "cash" in l.account)!;
    expect(cash.side).toBe("debit");
    expect(cash.usd.toFixed(2)).toBe("300.00");
    const rec = find(e, "receivables", "credit")!;
    expect(rec.usd.toFixed(2)).toBe("300.00");
    expect(rec.counterpartyId).toBe("c1");
    expect(find(e, "realisedFx", "credit")).toBeUndefined();
  });

  it("a refund with no USD figure is refused", () => {
    expect(() => creditNoteRefund({ ...refundBase, cashUsd: null })).toThrowError(
      expect.objectContaining({ code: "MISSING_USD" }),
    );
  });
});
