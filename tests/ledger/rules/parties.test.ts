import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { expectBalanced, lineOn, summary } from "../../helpers/ledger";
import { partyEntry, partySettlement, type PartyEntryFacts, type SettlementFacts } from "@/lib/ledger/rules/parties";

const D = (v: string | number) => new Prisma.Decimal(v);
const date = new Date("2026-12-05T10:00:00Z");
const missing = expect.objectContaining({ code: "MISSING_USD" });
const invalid = expect.objectContaining({ code: "INVALID_FACTS" });

const entry: PartyEntryFacts = {
  creditEntryId: "c1", date, type: "OPENING",
  moves: [{ counterpartyId: "p1", isVendor: false, direction: "RECEIVABLE", amountDelta: D(1000) }],
  currency: "USD", exchangeRate: D(7), usdRate: D(7),
};
const [debt] = entry.moves;
const settlement: SettlementFacts = {
  settlementId: "s1", date,
  legs: [
    { counterpartyId: "p1", isVendor: false, direction: "RECEIVABLE", amountDelta: D(-1000), currency: "USD", exchangeRate: D(7), usdRate: D(7) },
    { counterpartyId: "v1", isVendor: true, direction: "PAYABLE", amountDelta: D(-1000), currency: "USD", exchangeRate: D(7), usdRate: D(7) },
  ],
};
const [customer, vendor] = settlement.legs;

describe("partyEntry", () => {
  it("a customer's opening debt", () => {
    const e = partyEntry(entry);
    expectBalanced(e);
    expect([e.sourceType, e.sourceId]).toEqual(["PARTY_ENTRY", "c1"]);
    expect(summary(e)).toEqual(["debit receivables 1000.00", "credit openingBalances 1000.00"]);
    expect(lineOn(e, "receivables", "debit")!.counterpartyId).toBe("p1");
  });

  it("what we owed a vendor at the start", () => {
    const e = partyEntry({ ...entry, moves: [{ ...debt, direction: "PAYABLE", isVendor: true }] });
    expectBalanced(e);
    expect(summary(e)).toEqual(["credit payables 1000.00", "debit openingBalances 1000.00"]);
  });

  it("lowering a customer's debt by hand is a debt adjustment", () => {
    const e = partyEntry({ ...entry, type: "ADJUSTMENT", moves: [{ ...debt, amountDelta: D(-50) }] });
    expectBalanced(e);
    expect(summary(e)).toEqual(["credit receivables 50.00", "debit debtAdjustments 50.00"]);
  });

  it("undoing an opening debt that was partly paid leaves nothing in opening balances", () => {
    // Opened at 70,000 LYD, 50,000 paid since: the undo lands on both sides.
    const e = partyEntry({
      ...entry, currency: "LYD", exchangeRate: D(1),
      moves: [{ ...debt, amountDelta: D(-20000) }, { ...debt, direction: "PAYABLE", amountDelta: D(50000) }],
    });
    expectBalanced(e);
    expect(summary(e)).toEqual([
      "credit receivables 2857.14",
      "credit customerCredit 7142.86",
      "debit openingBalances 10000.00",
    ]);
  });

  it("split moves share one rounded total", () => {
    const e = partyEntry({
      ...entry, currency: "LYD", exchangeRate: D(1),
      moves: [{ ...debt, amountDelta: D("-33.33") }, { ...debt, direction: "PAYABLE", amountDelta: D("66.67") }],
    });
    expectBalanced(e);
    expect(lineOn(e, "openingBalances", "debit")!.usd.toFixed(2)).toBe("14.29");
  });

  it("moves that pull against each other, or none at all, are refused", () => {
    expect(() => partyEntry({ ...entry, moves: [debt, { ...debt, direction: "PAYABLE" }] })).toThrow(invalid);
    expect(() => partyEntry({ ...entry, moves: [] })).toThrow(invalid);
  });

  it("a party row with no USD rate is refused", () => {
    expect(() => partyEntry({ ...entry, currency: "LYD", exchangeRate: D(1), usdRate: null })).toThrow(missing);
  });
});

describe("partySettlement", () => {
  it("a customer pays our vendor", () => {
    const e = partySettlement(settlement);
    expectBalanced(e);
    expect([e.sourceType, e.sourceId]).toEqual(["PARTY_SETTLEMENT", "s1"]);
    expect(summary(e)).toEqual(["credit receivables 1000.00", "debit payables 1000.00"]);
    expect(lineOn(e, "payables", "debit")!.counterpartyId).toBe("v1");
  });

  it("a settlement at an agreed rate books the gap", () => {
    const e = partySettlement({
      ...settlement,
      legs: [customer, { ...vendor, amountDelta: D(-7500), currency: "LYD", exchangeRate: D(1) }],
    });
    expectBalanced(e);
    expect(summary(e)).toEqual(["credit receivables 1000.00", "debit payables 1071.43", "credit realisedFx 71.43"]);
  });

  it("a settlement needs exactly two legs", () => {
    expect(() => partySettlement({ ...settlement, legs: [customer] })).toThrow(invalid);
  });

  it("a settlement whose legs both cost us is refused", () => {
    expect(() =>
      partySettlement({ ...settlement, legs: [customer, { ...vendor, amountDelta: D(1000) }] }),
    ).toThrow(invalid);
  });
});
