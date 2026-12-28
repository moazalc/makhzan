import { perMain } from "../../helpers/rates";
import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../../helpers/db";
import { makeBankAccount, makeThirdParty } from "../../helpers/fixtures";
import { expectBalanced } from "../../helpers/ledger";
import { invoicePayment, type PaymentFacts } from "@/lib/ledger/rules/payments";
import { postRule } from "@/lib/ledger/rules/post-rule";
import { RuleError, type RuleEntry } from "@/lib/ledger/rules/types";

beforeEach(resetDb);

const D = (v: string | number) => new Prisma.Decimal(v);
const date = new Date("2026-12-05T10:00:00Z");

const alloc = (o: Partial<PaymentFacts["allocations"][number]> = {}): PaymentFacts["allocations"][number] => ({
  amount: D(1000), amountMain: D(1000), fxGainLossMain: D(0), bankRateDiffMain: null,
  invoiceCurrency: "USD", invoiceRateToMain: D(1), ...o,
});
const facts = (o: Partial<PaymentFacts> = {}): PaymentFacts => ({
  cashTxnId: "t1", date, direction: "SALE", counterpartyId: "c1", bankAccountId: "b1",
  accountCurrency: "LYD", cashAmount: D(7500), cashRateToMain: perMain(7),
  allocations: [alloc({ amountMain: D("1071.43"), bankRateDiffMain: D("71.43") })], ...o,
});
const line = (e: RuleEntry, key: string, side: string) =>
  e.lines.find((l) => ("system" in l.account ? l.account.system === key : key === "cash") && l.side === side);

describe("payment rule", () => {
  it("a USD invoice paid by transfer into a dinar account books the bank rate gap", () => {
    const e = invoicePayment(facts());
    expectBalanced(e);
    expect(e.sourceType).toBe("PAYMENT");
    expect(e.sourceId).toBe("t1");
    const cash = line(e, "cash", "debit")!;
    expect(cash.usd.toFixed(2)).toBe("1071.43");
    expect(cash.amount.toFixed(2)).toBe("7500.00");
    expect(cash.currency).toBe("LYD");
    expect(cash.rate.toString()).toBe("7");
    expect(cash.bankAccountId).toBe("b1");
    const rec = line(e, "receivables", "credit")!;
    expect(rec.usd.toFixed(2)).toBe("1000.00");
    expect(rec.amount.toFixed(2)).toBe("1000.00");
    expect(rec.currency).toBe("USD");
    expect(rec.counterpartyId).toBe("c1");
    expect(line(e, "bankRateDifference", "credit")!.usd.toFixed(2)).toBe("71.43");
    expect(e.lines).toHaveLength(3);
  });

  it("an LYD payment after the rate moved books realised FX", () => {
    const e = invoicePayment(facts({
      cashAmount: D(7000), cashRateToMain: perMain("7.2"),
      allocations: [alloc({
        amount: D(7000), amountMain: D("972.22"), fxGainLossMain: D("-27.78"),
        invoiceCurrency: "LYD", invoiceRateToMain: perMain(7),
      })],
    }));
    expectBalanced(e);
    expect(line(e, "cash", "debit")!.usd.toFixed(2)).toBe("972.22");
    expect(line(e, "realisedFx", "debit")!.usd.toFixed(2)).toBe("27.78");
    const rec = line(e, "receivables", "credit")!;
    expect(rec.usd.toFixed(2)).toBe("1000.00");
    expect(rec.amount.toFixed(2)).toBe("7000.00");
    expect(rec.rate.toString()).toBe("7");
  });

  it("paying a vendor mirrors the sale side", () => {
    const e = invoicePayment(facts({
      direction: "PURCHASE", cashAmount: D(-7000), cashRateToMain: perMain("7.2"),
      allocations: [alloc({
        amount: D(7000), amountMain: D("972.22"), fxGainLossMain: D("27.78"),
        invoiceCurrency: "LYD", invoiceRateToMain: perMain(7),
      })],
    }));
    expectBalanced(e);
    expect(line(e, "payables", "debit")!.usd.toFixed(2)).toBe("1000.00");
    expect(line(e, "cash", "credit")!.usd.toFixed(2)).toBe("972.22");
    expect(line(e, "cash", "credit")!.amount.toFixed(2)).toBe("7000.00");
    expect(line(e, "realisedFx", "credit")!.usd.toFixed(2)).toBe("27.78");
  });

  it("one cash row paying two invoices is one entry", () => {
    const e = invoicePayment(facts({
      accountCurrency: "USD", cashAmount: D(1000), cashRateToMain: D(1),
      allocations: [alloc({ amount: D(500), amountMain: D(500) }), alloc({ amount: D(500), amountMain: D(500) })],
    }));
    expectBalanced(e);
    expect(e.lines.filter((l) => "cash" in l.account)).toHaveLength(1);
    expect(line(e, "cash", "debit")!.usd.toFixed(2)).toBe("1000.00");
    const recs = e.lines.filter((l) => "system" in l.account && l.account.system === "receivables");
    expect(recs).toHaveLength(2);
    for (const r of recs) {
      expect(r.side).toBe("credit");
      expect(r.usd.toFixed(2)).toBe("500.00");
    }
  });

  it("a payment with no USD figure is refused", () => {
    try {
      invoicePayment(facts({ allocations: [alloc({ amountMain: null })] }));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(RuleError);
      expect((e as RuleError).code).toBe("MISSING_USD");
    }
  });

  it("rule output posts through postRule", async () => {
    const bank = await makeBankAccount();
    const party = await makeThirdParty();
    const entry = invoicePayment(facts({ bankAccountId: bank.id, counterpartyId: party.id }));
    expectBalanced(entry);
    const posted = await prisma.$transaction((tx) => postRule(tx, entry));
    const row = await prisma.journalEntry.findUniqueOrThrow({ where: { id: posted.id }, include: { lines: true } });
    expect(row.lines).toHaveLength(3);
    const sum = (k: "debitMain" | "creditMain") =>
      row.lines.reduce((s, l) => s.plus(l[k]), new Prisma.Decimal(0)).toFixed(2);
    expect(sum("debitMain")).toBe("1071.43");
    expect(sum("creditMain")).toBe("1071.43");
  });
});
