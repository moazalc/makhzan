import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../../helpers/db";
import { makeBankAccount } from "../../helpers/fixtures";
import { expectBalanced, summary } from "../../helpers/ledger";
import { debit, credit, keepCents, usdHeld } from "@/lib/ledger/rules/lines";
import { creditNoteRefund, type RefundFacts } from "@/lib/ledger/rules/returns";
import { manualCash } from "@/lib/ledger/rules/cash";
import { landedCostPayment } from "@/lib/ledger/rules/purchases";
import { postRule } from "@/lib/ledger/rules/post-rule";
import type { RuleEntry } from "@/lib/ledger/rules/types";

beforeEach(resetDb);

const D = (v: string | number) => new Prisma.Decimal(v);
const date = new Date("2026-12-05T10:00:00Z");
const lyd = (amount: string) => ({ amount: D(amount), currency: "LYD" as const, rate: D(7) });
const kept = (e: RuleEntry): RuleEntry => ({ ...e, lines: keepCents(e.lines) });

describe("kept cents", () => {
  it("a line holding an amount survives a zero USD value", () => {
    const l = debit({ system: "receivables" }, D(0), lyd("0.03"));
    expect(l).toHaveLength(1);
    expect(l[0].usd.toFixed(2)).toBe("0.00");
    expect(debit({ system: "sales" }, D(0), usdHeld(D(0)))).toEqual([]);
  });

  it("keepCents raises it to a cent and balances with rounding", () => {
    const lines = keepCents([
      ...debit({ system: "stock" }, D(10), usdHeld(D(10))),
      ...credit({ system: "sales" }, D(10), usdHeld(D(10))),
      ...debit({ system: "receivables" }, D(0), lyd("0.03")),
    ]);
    expectBalanced({ date, sourceType: "T", sourceId: "t", lines });
    expect(summary({ date, sourceType: "T", sourceId: "t", lines })).toEqual([
      "debit stock 10.00",
      "credit sales 10.00",
      "debit receivables 0.01",
      "credit rounding 0.01",
    ]);
  });

  it("a tiny refund instalment keeps its customer credit line", () => {
    const f: RefundFacts = {
      cashTxnId: "tx1", date, direction: "SALE", counterpartyId: "c1", bankAccountId: "acc1", currency: "LYD",
      cashAmount: D("-0.03"), cashExchangeRate: D(1), cashUsdRate: D("7.2"), cashMain: D("0.00"),
      total: D(1400), creditOpened: D(1400), totalMain: D(200), exchangeRate: D(1), usdRate: D(7),
      refundedBefore: D(0),
    };
    const e = kept(creditNoteRefund(f));
    expectBalanced(e);
    const cc = e.lines.find((l) => "system" in l.account && l.account.system === "customerCredit")!;
    expect([cc.usd.toFixed(2), cc.amount.toFixed(2)]).toEqual(["0.01", "0.03"]);
  });

  it("a receipt far above a tiny debt keeps the debt's line", () => {
    const e = kept(
      manualCash({
        cashTxnId: "t1", date, type: "MANUAL_IN", bankAccountId: "b1", currency: "LYD",
        amountDelta: D(500), exchangeRate: D(1), usdRate: D(7),
        credits: [
          { counterpartyId: "p1", isVendor: false, direction: "RECEIVABLE", amountDelta: D("-0.02") },
          { counterpartyId: "p1", isVendor: false, direction: "PAYABLE", amountDelta: D("499.98") },
        ],
      }),
    );
    expectBalanced(e);
    const r = e.lines.find((l) => "system" in l.account && l.account.system === "receivables")!;
    expect([r.side, r.usd.toFixed(2), r.amount.toFixed(2)]).toEqual(["credit", "0.01", "0.02"]);
  });

  it("a landed-cost slice worth under a cent keeps its lines", () => {
    const e = kept(
      landedCostPayment({
        paymentId: "lp1", date, lineAmount: D("0.01"), lineCurrency: "LYD", lineExchangeRate: D(1), lineUsdRate: D(7),
        bookedMain: D("0.00"), amountMain: D("0.00"),
        paidFrom: { method: "CASH", bankAccountId: "b1", currency: "LYD", amount: D("0.01"), exchangeRate: D(1), usdRate: D(7) },
      }),
    );
    expectBalanced(e);
    expect(summary(e)).toEqual(["debit landedCostsToPay 0.01", "credit cash 0.01"]);
  });

  it("postRule keeps the cents", async () => {
    const bank = await makeBankAccount();
    const entry: RuleEntry = {
      date, sourceType: "T", sourceId: "t1",
      lines: [
        ...debit({ cash: bank.id }, D(10), lyd("70"), { bankAccountId: bank.id }),
        ...credit({ system: "sales" }, D(10), usdHeld(D(10))),
        ...debit({ system: "receivables" }, D(0), lyd("0.02")),
      ],
    };
    const posted = await prisma.$transaction((tx) => postRule(tx, entry));
    const lines = await prisma.journalLine.findMany({ where: { entryId: posted.id }, include: { account: true } });
    const byKey = Object.fromEntries(lines.map((l) => [l.account.systemKey, l]));
    expect(byKey.receivables.debitMain.toFixed(2)).toBe("0.01");
    expect(byKey.receivables.amount.toFixed(2)).toBe("0.02");
    expect(byKey.rounding.creditMain.toFixed(2)).toBe("0.01");
  });
});
