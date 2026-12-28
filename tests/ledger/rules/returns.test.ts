import { perMain } from "../../helpers/rates";
import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { expectBalanced } from "../../helpers/ledger";
import {
  creditNote,
  creditNoteRefund,
  crossedMainOf,
  type CreditNoteFacts,
  type RefundFacts,
} from "@/lib/ledger/rules/returns";
import { RuleError, type RuleEntry } from "@/lib/ledger/rules/types";

const D = (v: string | number) => new Prisma.Decimal(v);
const date = new Date("2026-12-05T10:00:00Z");

const base: CreditNoteFacts = {
  noteId: "cn1", date, direction: "SALE", counterpartyId: "c1",
  currency: "USD", rateToMain: D(1),
  total: D(950), creditOpened: D(0),
  subtotalMain: D(950), taxTotalMain: D(0), totalMain: D(950), bankRateDiffMain: null,
  stockLines: [],
};

const find = (e: RuleEntry, key: string, side: string) =>
  e.lines.find((l) => "system" in l.account && l.account.system === key && l.side === side);

describe("creditNote", () => {
  it("a return on an unpaid invoice reduces receivables", () => {
    const e = creditNote({ ...base, stockLines: [{ productId: "p1", quantity: D(2), unitCostMain: D(10) }] });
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
      stockLines: [{ productId: "p1", quantity: D(2), unitCostMain: D(10) }],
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
      ...base, currency: "LYD", rateToMain: perMain(7), total: D(7500), creditOpened: D(7500),
      subtotalMain: D("1071.43"), totalMain: D("1071.43"), bankRateDiffMain: D("71.43"),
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
    const e = creditNote({ ...base, total: D(1050), subtotalMain: D(1000), taxTotalMain: D(50), totalMain: D(1050) });
    expectBalanced(e);
    expect(find(e, "tax", "debit")!.usd.toFixed(2)).toBe("50.00");
    expect(find(e, "receivables", "credit")!.usd.toFixed(2)).toBe("1050.00");
  });

  it("a purchase return books the cost difference to cost of goods sold", () => {
    const e = creditNote({
      ...base, direction: "PURCHASE", total: D(300), subtotalMain: D(300), totalMain: D(300),
      stockLines: [{ productId: "p1", quantity: D(3), unitCostMain: D(110) }],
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
    const e = creditNote({ ...base, direction: "PURCHASE", total: D(50), subtotalMain: D(50), totalMain: D(50) });
    expectBalanced(e);
    expect(find(e, "payables", "debit")!.usd.toFixed(2)).toBe("50.00");
    expect(find(e, "cogs", "credit")!.usd.toFixed(2)).toBe("50.00");
    expect(find(e, "stock", "credit")).toBeUndefined();
  });

  it("a purchase return on a paid invoice debits receivables for the crossed part", () => {
    const e = creditNote({
      ...base, direction: "PURCHASE", total: D(300), creditOpened: D(100),
      subtotalMain: D(290), taxTotalMain: D(10), totalMain: D(300),
      stockLines: [{ productId: "p1", quantity: D(2), unitCostMain: D(145) }],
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
      creditNote({ ...base, stockLines: [{ productId: "p1", quantity: D(2), unitCostMain: null }] });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(RuleError);
      expect((err as RuleError).code).toBe("MISSING_COST");
    }
  });

  it("a note with no USD total is refused", () => {
    expect(() => creditNote({ ...base, totalMain: null })).toThrowError(
      expect.objectContaining({ code: "MISSING_USD" }),
    );
  });

  it("a fully crossed note with tax uses the stored total", () => {
    const e = creditNote({
      ...base, currency: "LYD", rateToMain: perMain(7), total: D("20.06"), creditOpened: D("20.06"),
      subtotalMain: D("1.43"), taxTotalMain: D("1.43"), totalMain: D("2.86"),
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
      creditNote({ ...base, direction: "PURCHASE", bankRateDiffMain: D(5) }),
    ).toThrowError(expect.objectContaining({ code: "INVALID_FACTS" }));
  });

  it("a total that is not subtotal plus tax is refused, not absorbed by rounding", () => {
    expect(() => creditNote({ ...base, totalMain: D("950.01") })).toThrowError(
      expect.objectContaining({ code: "INVALID_FACTS" }),
    );
  });
  it("a crossed part that rounds to nothing takes a cent from the kept part", () => {
    const e = creditNote({
      ...base, currency: "LYD", rateToMain: perMain(7), total: D(700), creditOpened: D("0.01"),
      subtotalMain: D(100), totalMain: D(100),
    });
    expectBalanced(e);
    const cc = find(e, "customerCredit", "credit")!;
    expect(cc.usd.toFixed(2)).toBe("0.01");
    expect(cc.amount.toFixed(2)).toBe("0.01");
    const rec = find(e, "receivables", "credit")!;
    expect(rec.usd.toFixed(2)).toBe("99.99");
    expect(rec.amount.toFixed(2)).toBe("699.99");
  });

  it("a kept part that rounds to nothing takes a cent from the crossed part", () => {
    const e = creditNote({
      ...base, direction: "PURCHASE", currency: "LYD", rateToMain: perMain(7), total: D("20.06"), creditOpened: D("20.05"),
      subtotalMain: D("1.43"), taxTotalMain: D("1.43"), totalMain: D("2.86"),
    });
    expectBalanced(e);
    const rec = find(e, "receivables", "debit")!;
    expect(rec.usd.toFixed(2)).toBe("2.85");
    expect(rec.amount.toFixed(2)).toBe("20.05");
    const pay = find(e, "payables", "debit")!;
    expect(pay.usd.toFixed(2)).toBe("0.01");
    expect(pay.amount.toFixed(2)).toBe("0.01");
  });

  it("a split note too small to spare a cent is refused", () => {
    expect(() =>
      creditNote({
        ...base, currency: "LYD", rateToMain: perMain(7), total: D("0.07"), creditOpened: D("0.03"),
        subtotalMain: D("0.01"), totalMain: D("0.01"),
      }),
    ).toThrowError(expect.objectContaining({ code: "INVALID_FACTS" }));
  });
});


// A LYD note at 7 that crossed all of its 1400 LYD: 200.00 USD of credit.
const refundBase: RefundFacts = {
  cashTxnId: "tx1", date, direction: "SALE", counterpartyId: "c1", bankAccountId: "acc1", currency: "LYD",
  cashAmount: D(-1400), cashRateToMain: perMain("7.2"), cashMain: D("-194.44"),
  total: D(1400), creditOpened: D(1400), totalMain: D(200), rateToMain: perMain(7),
  refundedBefore: D(0),
};

const cashLine = (e: RuleEntry) => e.lines.find((l) => "cash" in l.account)!;

describe("creditNoteRefund", () => {
  it("a refund after the rate moved clears the credit at the note's USD and books realised FX", () => {
    const e = creditNoteRefund(refundBase);
    expectBalanced(e);
    expect(e.sourceType).toBe("CREDIT_NOTE_REFUND");
    expect(e.sourceId).toBe("tx1");
    const cc = find(e, "customerCredit", "debit")!;
    expect(cc.usd.toFixed(2)).toBe("200.00");
    expect(cc.amount.toFixed(2)).toBe("1400.00");
    expect(cc.currency).toBe("LYD");
    expect(cc.rate.toString()).toBe("7");
    expect(cc.counterpartyId).toBe("c1");
    const cash = cashLine(e);
    expect(cash.side).toBe("credit");
    expect(cash.usd.toFixed(2)).toBe("194.44");
    expect(cash.amount.toFixed(2)).toBe("1400.00");
    expect(cash.rate.toString()).toBe("7.2");
    expect(cash.bankAccountId).toBe("acc1");
    expect(find(e, "realisedFx", "credit")!.usd.toFixed(2)).toBe("5.56");
  });

  it("two instalments clear exactly the credit the note booked", () => {
    const first = creditNoteRefund({ ...refundBase, cashAmount: D(-700), cashMain: D("-97.22") });
    const second = creditNoteRefund({ ...refundBase, cashAmount: D(-700), cashMain: D("-97.22"), refundedBefore: D(700) });
    expectBalanced(first);
    expectBalanced(second);
    const a = find(first, "customerCredit", "debit")!;
    const b = find(second, "customerCredit", "debit")!;
    expect(a.amount.plus(b.amount).toFixed(2)).toBe("1400.00");
    expect(a.usd.plus(b.usd).toFixed(2)).toBe("200.00");
  });

  it("instalments that would round apart one by one still add up to the booked USD", () => {
    // 100 LYD at 7 = 14.29 USD; 33.33 + 33.33 + 33.34 converted one by one is 14.28.
    const note = { ...refundBase, total: D(100), creditOpened: D(100), totalMain: D("14.29") };
    const parts = [D("33.33"), D("33.33"), D("33.34")];
    let before = D(0);
    let usd = D(0);
    for (const part of parts) {
      const e = creditNoteRefund({
        ...note, cashAmount: part.negated(), cashRateToMain: perMain(7), cashMain: part.div(7).toDecimalPlaces(2).negated(),
        refundedBefore: before,
      });
      expectBalanced(e);
      usd = usd.plus(find(e, "customerCredit", "debit")!.usd);
      before = before.plus(part);
    }
    expect(usd.toFixed(2)).toBe("14.29");
  });

  it("a refund on a partly crossed note clears the crossed part's USD", () => {
    const note = { total: D(2100), creditOpened: D(1400), totalMain: D(300) };
    expect(crossedMainOf({ ...refundBase, ...note }).toFixed(2)).toBe("200.00");
    const e = creditNoteRefund({ ...refundBase, ...note });
    expectBalanced(e);
    expect(find(e, "customerCredit", "debit")!.usd.toFixed(2)).toBe("200.00");
  });

  it("a vendor refund lands in cash and clears receivables at the note's USD", () => {
    const e = creditNoteRefund({
      ...refundBase, direction: "PURCHASE", total: D(700), creditOpened: D(700), totalMain: D(100),
      cashAmount: D(700), cashMain: D("97.22"),
    });
    expectBalanced(e);
    const cash = cashLine(e);
    expect(cash.side).toBe("debit");
    expect(cash.usd.toFixed(2)).toBe("97.22");
    const rec = find(e, "receivables", "credit")!;
    expect(rec.usd.toFixed(2)).toBe("100.00");
    expect(rec.amount.toFixed(2)).toBe("700.00");
    expect(rec.rate.toString()).toBe("7");
    expect(rec.counterpartyId).toBe("c1");
    expect(find(e, "realisedFx", "debit")!.usd.toFixed(2)).toBe("2.78");
  });

  it("a refund with no USD figure is refused", () => {
    expect(() => creditNoteRefund({ ...refundBase, cashMain: null })).toThrowError(
      expect.objectContaining({ code: "MISSING_USD" }),
    );
  });

  it("cash moving the wrong way is refused", () => {
    for (const f of [
      { ...refundBase, cashAmount: D(1400), cashMain: D("194.44") },
      { ...refundBase, direction: "PURCHASE" as const },
      { ...refundBase, cashAmount: D(0), cashMain: D(0) },
    ]) {
      expect(() => creditNoteRefund(f)).toThrowError(expect.objectContaining({ code: "INVALID_FACTS" }));
    }
  });

  it("a note that opened no credit is refused", () => {
    expect(() => creditNoteRefund({ ...refundBase, creditOpened: D(0) })).toThrowError(
      expect.objectContaining({ code: "INVALID_FACTS" }),
    );
  });

  it("refunding more than the credit opened is refused", () => {
    expect(() => creditNoteRefund({ ...refundBase, cashAmount: D(-700), refundedBefore: D("700.01") })).toThrowError(
      expect.objectContaining({ code: "INVALID_FACTS" }),
    );
  });
});
