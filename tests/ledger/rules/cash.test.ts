import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { expectBalanced, lineOn, summary } from "../../helpers/ledger";
import { bankTransfer, manualCash, type ManualCashFacts, type TransferFacts } from "@/lib/ledger/rules/cash";
import type { PartyMove } from "@/lib/ledger/rules/party";

const D = (v: string | number) => new Prisma.Decimal(v);
const date = new Date("2026-12-05T10:00:00Z");
const invalid = expect.objectContaining({ code: "INVALID_FACTS" });

const transfer: TransferFacts = {
  transferId: "tr1", date,
  out: { bankAccountId: "b1", currency: "LYD", amountDelta: D(-1000), amountDeltaUsd: D("-142.86"), exchangeRate: D(1), usdRate: D(7) },
  into: { bankAccountId: "b2", currency: "LYD", amountDelta: D(1000), amountDeltaUsd: D("142.86"), exchangeRate: D(1), usdRate: D(7) },
};

const opening: ManualCashFacts = {
  cashTxnId: "t1", date, type: "OPENING", bankAccountId: "b1",
  currency: "LYD", amountDelta: D(70000), exchangeRate: D(1), usdRate: D(7), credits: [],
};
const receipt: ManualCashFacts = {
  ...opening, type: "MANUAL_IN", currency: "USD", amountDelta: D(800), exchangeRate: D(7), usdRate: D(7),
};
const move = (direction: PartyMove["direction"], amountDelta: string | number, isVendor = false): PartyMove => ({
  counterpartyId: "p1", isVendor, direction, amountDelta: D(amountDelta),
});

describe("bankTransfer", () => {
  it("a transfer in one currency is two lines", () => {
    const e = bankTransfer(transfer);
    expectBalanced(e);
    expect([e.sourceType, e.sourceId]).toEqual(["BANK_TRANSFER", "tr1"]);
    expect(summary(e)).toEqual(["debit cash 142.86", "credit cash 142.86"]);
    expect(lineOn(e, "cash", "debit")!.bankAccountId).toBe("b2");
    expect(lineOn(e, "cash", "credit")!.bankAccountId).toBe("b1");
  });

  it("changing dinars to dollars above the cash rate books the bank rate difference", () => {
    const e = bankTransfer({
      ...transfer,
      out: { ...transfer.out, amountDelta: D(-7500), amountDeltaUsd: D("-1071.43") },
      into: { ...transfer.into, currency: "USD", amountDelta: D(1000), amountDeltaUsd: D(1000), exchangeRate: D(7) },
    });
    expectBalanced(e);
    expect(summary(e)).toEqual(["debit cash 1000.00", "credit cash 1071.43", "debit bankRateDifference 71.43"]);
  });

  it("a transfer with its legs swapped is refused", () => {
    expect(() => bankTransfer({ ...transfer, out: transfer.into, into: transfer.out })).toThrow(invalid);
  });

  it("a transfer leg with no USD figure is refused", () => {
    expect(() => bankTransfer({ ...transfer, out: { ...transfer.out, amountDeltaUsd: null } })).toThrow(
      expect.objectContaining({ code: "MISSING_USD" }),
    );
  });
});

describe("manualCash", () => {
  it("an opening balance", () => {
    const e = manualCash(opening);
    expectBalanced(e);
    expect([e.sourceType, e.sourceId]).toEqual(["MANUAL_CASH", "t1"]);
    expect(summary(e)).toEqual(["debit cash 10000.00", "credit openingBalances 10000.00"]);
    const cash = lineOn(e, "cash", "debit")!;
    expect([cash.amount.toFixed(2), cash.currency, cash.bankAccountId]).toEqual(["70000.00", "LYD", "b1"]);
  });

  it("a reversed opening balance cancels in USD", () => {
    const e = manualCash({ ...opening, cashTxnId: "t2", amountDelta: D(-70000) });
    expectBalanced(e);
    expect(summary(e)).toEqual(["credit cash 10000.00", "debit openingBalances 10000.00"]);
  });

  it("a short till is a cash difference", () => {
    const e = manualCash({ ...opening, type: "ADJUSTMENT", amountDelta: D(-20) });
    expectBalanced(e);
    expect(summary(e)).toEqual(["credit cash 2.86", "debit cashDifferences 2.86"]);
  });

  it("a receipt above the debt opens customer credit", () => {
    const e = manualCash({ ...receipt, credits: [move("RECEIVABLE", -300), move("PAYABLE", 500)] });
    expectBalanced(e);
    expect(summary(e)).toEqual(["debit cash 800.00", "credit receivables 300.00", "credit customerCredit 500.00"]);
    expect(lineOn(e, "receivables", "credit")!.counterpartyId).toBe("p1");
  });

  it("paying a vendor by hand", () => {
    const e = manualCash({
      ...receipt, type: "MANUAL_OUT", amountDelta: D(-500), credits: [move("PAYABLE", -500, true)],
    });
    expectBalanced(e);
    expect(summary(e)).toEqual(["credit cash 500.00", "debit payables 500.00"]);
  });

  it("split party lines add up to the cash", () => {
    const e = manualCash({
      ...receipt, currency: "LYD", exchangeRate: D(1), amountDelta: D(100),
      credits: [move("RECEIVABLE", "-33.33"), move("PAYABLE", "66.67")],
    });
    expectBalanced(e);
    expect(summary(e)).toEqual(["debit cash 14.29", "credit receivables 4.76", "credit customerCredit 9.53"]);
  });

  it("undoing a receipt whose credit was used lands on both sides", () => {
    const e = manualCash({
      ...receipt, amountDelta: D(-800), credits: [move("PAYABLE", -200), move("RECEIVABLE", 600)],
    });
    expectBalanced(e);
    expect(summary(e)).toEqual(["credit cash 800.00", "debit customerCredit 200.00", "debit receivables 600.00"]);
  });

  it("party rows that do not match the cash are refused", () => {
    expect(() => manualCash({ ...receipt, credits: [move("RECEIVABLE", -300)] })).toThrow(invalid);
    expect(() => manualCash({ ...receipt, credits: [move("RECEIVABLE", 800)] })).toThrow(invalid);
    expect(() => manualCash({ ...opening, credits: [move("PAYABLE", 70000)] })).toThrow(invalid);
  });

  it("a cash row with no USD rate is refused", () => {
    expect(() => manualCash({ ...opening, usdRate: null })).toThrow(expect.objectContaining({ code: "MISSING_USD" }));
  });

  it("owner deposit credits capital", () => {
    const e = manualCash({
      ...opening, type: "OWNER_IN", amountDelta: D(650), exchangeRate: D(1), usdRate: D("6.5"), credits: [],
    });
    expectBalanced(e);
    expect(summary(e)).toEqual(["debit cash 100.00", "credit ownerCapital 100.00"]);
  });

  it("owner withdrawal debits drawings", () => {
    const e = manualCash({
      ...opening, type: "OWNER_OUT", amountDelta: D(-650), exchangeRate: D(1), usdRate: D("6.5"), credits: [],
    });
    expectBalanced(e);
    expect(summary(e)).toEqual(["credit cash 100.00", "debit ownerDrawings 100.00"]);
  });

  it("owner rows move no party", () => {
    const facts = { ...opening, amountDelta: D(650), usdRate: D("6.5"), credits: [move("RECEIVABLE", -650)] };
    expect(() => manualCash({ ...facts, type: "OWNER_IN" })).toThrow(invalid);
    expect(() => manualCash({ ...facts, type: "OWNER_OUT", amountDelta: D(-650) })).toThrow(invalid);
  });
});
