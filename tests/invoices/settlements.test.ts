import { describe, expect, it } from "vitest";
import {
  settlementRows,
  type SettlementAllocation,
  type SettlementCreditNote,
  type SettlementRefund,
} from "@/modules/invoices/settlements";

// ---------------------------------------------------------------------------
// The settlement tab's row builder. Everything worth proving about that table
// is here: which date a row dates itself by, and how sign and colour are
// decided — the two things the old stacked lists got to hard-code because each
// list held exactly one kind of row, and the one table cannot.
// ---------------------------------------------------------------------------

const account = { id: "acc1", name: "الوحدة", nameEn: "Wahda Bank" };

const allocation = (over: Partial<SettlementAllocation> = {}): SettlementAllocation => ({
  id: "alloc1",
  amount: "3000.00",
  amountBase: "16500.00",
  exchangeRate: "5.500000",
  createdAt: new Date("2026-04-02T09:00:00Z"),
  cashTxn: {
    ref: "RV-00142",
    externalRef: "chq 88123",
    valueDate: new Date("2026-03-12T00:00:00Z"),
    account,
  },
  ...over,
});

const creditNote = (over: Partial<SettlementCreditNote> = {}): SettlementCreditNote => ({
  id: "cn1",
  ref: "SI0009",
  number: "CN-2026-0007",
  status: "VALIDATED",
  total: "450.00",
  totalBase: "2475.00",
  refundedAmount: "0",
  creditOpened: "450.00",
  exchangeRate: "5.500000",
  date: new Date("2026-03-18T00:00:00Z"),
  ...over,
});

const refund = (over: Partial<SettlementRefund> = {}): SettlementRefund => ({
  id: "txn1",
  ref: "PV-00301",
  externalRef: null,
  valueDate: new Date("2026-04-20T00:00:00Z"),
  amountDelta: "-450.00",
  amountDeltaBase: "-2475.00",
  exchangeRate: "5.500000",
  account,
  ...over,
});

describe("settlementRows — dates", () => {
  it("dates a payment by the cash leg's value date, not by when it was typed", () => {
    const [row] = settlementRows({ direction: "SALE", allocations: [allocation()] });
    // createdAt is three weeks later: a payment entered late must still sit on
    // the day the money actually moved.
    expect(row.date.toISOString()).toBe("2026-03-12T00:00:00.000Z");
  });

  it("falls back to createdAt when the cash leg is missing", () => {
    const [row] = settlementRows({
      direction: "SALE",
      allocations: [allocation({ cashTxn: null })],
    });
    expect(row.date.toISOString()).toBe("2026-04-02T09:00:00.000Z");
    expect(row.account).toBeNull();
    expect(row.ref).toBeNull();
  });

  it("orders oldest first across all three kinds, breaking ties on id", () => {
    const rows = settlementRows({
      direction: "SALE",
      allocations: [allocation(), allocation({ id: "alloc2" })],
      creditNotes: [creditNote()],
      refunds: [refund()],
    });
    expect(rows.map((r) => r.id)).toEqual(["alloc1", "alloc2", "cn1", "txn1"]);
  });
});

describe("settlementRows — sign and tone", () => {
  it("reads a sale payment as money in", () => {
    const [row] = settlementRows({ direction: "SALE", allocations: [allocation()] });
    expect(row).toMatchObject({ sign: "+", tone: "success" });
  });

  it("reads a purchase payment as money out", () => {
    const [row] = settlementRows({ direction: "PURCHASE", allocations: [allocation()] });
    expect(row).toMatchObject({ sign: "−", tone: "destructive" });
  });

  it("always subtracts a credit note, but colours it by whose document it is", () => {
    const [sale] = settlementRows({ direction: "SALE", creditNotes: [creditNote()] });
    const [purchase] = settlementRows({ direction: "PURCHASE", creditNotes: [creditNote()] });
    // A customer's return costs us; a vendor's credit saves us. Same minus.
    expect(sale).toMatchObject({ sign: "−", tone: "destructive" });
    expect(purchase).toMatchObject({ sign: "−", tone: "success" });
  });

  it("takes a refund's direction from the ledger's own sign, not from the document", () => {
    const [out] = settlementRows({ direction: "SALE", refunds: [refund()] });
    expect(out).toMatchObject({ sign: "−", tone: "destructive", amount: "450.00" });

    const [into] = settlementRows({
      direction: "PURCHASE",
      refunds: [refund({ amountDelta: "450.00", amountDeltaBase: "2475.00" })],
    });
    expect(into).toMatchObject({ sign: "+", tone: "success", amount: "450.00" });
  });

  it("strips the ledger's sign from the displayed figure", () => {
    const [row] = settlementRows({ direction: "SALE", refunds: [refund()] });
    expect(row.amount).toBe("450.00");
    expect(row.amountBase).toBe("2475.00");
  });
});

describe("settlementRows — references", () => {
  it("carries the voucher and the hand-recorded reference separately", () => {
    const [row] = settlementRows({ direction: "SALE", allocations: [allocation()] });
    expect(row).toMatchObject({ ref: "RV-00142", externalRef: "chq 88123", href: null });
    expect(row.account).toEqual(account);
  });

  it("links a credit note to its own page, on the right side of the app", () => {
    const [sale] = settlementRows({ direction: "SALE", creditNotes: [creditNote()] });
    const [purchase] = settlementRows({ direction: "PURCHASE", creditNotes: [creditNote()] });
    expect(sale.href).toBe("/invoices/cn1");
    expect(purchase.href).toBe("/invoices/purchases/cn1");
  });

  it("names a credit note by its permanent number, falling back to the draft handle", () => {
    const [numbered] = settlementRows({ direction: "SALE", creditNotes: [creditNote()] });
    expect(numbered.ref).toBe("CN-2026-0007");

    const [draft] = settlementRows({
      direction: "SALE",
      creditNotes: [creditNote({ number: null, status: "DRAFT" })],
    });
    expect(draft.ref).toBe("SI0009");
    expect(draft.status).toBe("DRAFT");
  });

  it("derives the return's chip from what happened to its money, never from its stored status", () => {
    // The stored status never leaves VALIDATED; a fully refunded note must not
    // keep reading "unpaid" on the invoice that raised it.
    const [partly] = settlementRows({
      direction: "SALE",
      creditNotes: [creditNote({ refundedAmount: "200.00" })],
    });
    expect(partly.status).toBe("PARTLY_REFUNDED");

    const [paid] = settlementRows({
      direction: "SALE",
      creditNotes: [creditNote({ refundedAmount: "450.00" })],
    });
    expect(paid.status).toBe("REFUNDED");

    const [absorbed] = settlementRows({
      direction: "SALE",
      creditNotes: [creditNote({ creditOpened: "0" })],
    });
    expect(absorbed.status).toBe("ABSORBED");

    // A return from before creditOpened existed: it opened nothing by the
    // ledger's account, yet cash went out against it under the old cap. Saying
    // "taken off what they owe" would hide money that left the drawer.
    const [legacy] = settlementRows({
      direction: "SALE",
      creditNotes: [creditNote({ creditOpened: "0", refundedAmount: "50.00" })],
    });
    expect(legacy.status).toBe("REFUNDED");
  });
});
