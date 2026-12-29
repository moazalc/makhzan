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

const account = { id: "acc1", name: "الوحدة", nameEn: "Wahda Bank", currency: "LYD" as const };

const allocation = (over: Partial<SettlementAllocation> = {}): SettlementAllocation => ({
  id: "alloc1",
  amount: "3000.00",
  amountMain: "3000.00",
  rateToMain: "1",
  createdAt: new Date("2026-04-02T09:00:00Z"),
  cashTxn: {
    ref: "RV-00142",
    externalRef: "chq 88123",
    valueDate: new Date("2026-03-12T00:00:00Z"),
    amountDelta: "16500.00",
    _count: { invoiceAllocations: 1 },
    rateToMain: "0.181818181818182",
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
  totalMain: "450.00",
  refundedAmount: "0",
  creditOpened: "450.00",
  date: new Date("2026-03-18T00:00:00Z"),
  ...over,
});

const refund = (over: Partial<SettlementRefund> = {}): SettlementRefund => ({
  id: "txn1",
  ref: "PV-00301",
  externalRef: null,
  valueDate: new Date("2026-04-20T00:00:00Z"),
  amountDelta: "-450.00",
  amountDeltaMain: "-430.00",
  account: { ...account, currency: "USD" },
  creditSettlements: [{ amountDelta: "450.00" }],
  ...over,
});

/** A dollar invoice in a company whose cash is dinars. */
const rowsOf = (args: Omit<Parameters<typeof settlementRows>[0], "currency">) =>
  settlementRows({ currency: "USD", ...args });

describe("settlementRows — what was really handed over", () => {
  it("shows the dinars and their rate on a dollar invoice paid in dinars", () => {
    const [row] = rowsOf({ direction: "SALE", allocations: [allocation()] });
    expect(row).toMatchObject({
      amount: "3000.00",
      amountMain: "3000.00",
      cashLeg: { amount: "16500.00", currency: "LYD", rate: "5.5" },
    });
  });

  it("stays quiet when the account is in the document's own currency", () => {
    const [row] = rowsOf({
      direction: "SALE",
      allocations: [allocation({ cashTxn: { ...allocation().cashTxn!, account: { ...account, currency: "USD" } } })],
    });
    expect(row.cashLeg).toBeNull();
  });
});

describe("settlementRows — dates", () => {
  it("dates a payment by the cash leg's value date, not by when it was typed", () => {
    const [row] = rowsOf({ direction: "SALE", allocations: [allocation()] });
    // createdAt is three weeks later: a payment entered late must still sit on
    // the day the money actually moved.
    expect(row.date.toISOString()).toBe("2026-03-12T00:00:00.000Z");
  });

  it("falls back to createdAt when the cash leg is missing", () => {
    const [row] = rowsOf({
      direction: "SALE",
      allocations: [allocation({ cashTxn: null })],
    });
    expect(row.date.toISOString()).toBe("2026-04-02T09:00:00.000Z");
    expect(row.account).toBeNull();
    expect(row.ref).toBeNull();
  });

  it("orders oldest first across all three kinds, breaking ties on id", () => {
    const rows = rowsOf({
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
    const [row] = rowsOf({ direction: "SALE", allocations: [allocation()] });
    expect(row).toMatchObject({ sign: "+", tone: "success" });
  });

  it("reads a purchase payment as money out", () => {
    const [row] = rowsOf({ direction: "PURCHASE", allocations: [allocation()] });
    expect(row).toMatchObject({ sign: "−", tone: "destructive" });
  });

  it("always subtracts a credit note, but colours it by whose document it is", () => {
    const [sale] = rowsOf({ direction: "SALE", creditNotes: [creditNote()] });
    const [purchase] = rowsOf({ direction: "PURCHASE", creditNotes: [creditNote()] });
    // A customer's return costs us; a vendor's credit saves us. Same minus.
    expect(sale).toMatchObject({ sign: "−", tone: "destructive" });
    expect(purchase).toMatchObject({ sign: "−", tone: "success" });
  });

  it("takes a refund's direction from the ledger's own sign, not from the document", () => {
    const [out] = rowsOf({ direction: "SALE", refunds: [refund()] });
    expect(out).toMatchObject({ sign: "−", tone: "destructive", amount: "450.00" });

    const [into] = rowsOf({
      direction: "PURCHASE",
      refunds: [refund({ amountDelta: "450.00", amountDeltaMain: "430.00" })],
    });
    expect(into).toMatchObject({ sign: "+", tone: "success", amount: "450.00" });
  });

  it("shows dinars handed back in the note's own currency, with the dinars beside it", () => {
    const [row] = rowsOf({
      direction: "SALE",
      refunds: [refund({ account, amountDelta: "-840.00", amountDeltaMain: "-115.07", creditSettlements: [{ amountDelta: "120.00" }] })],
    });
    expect(row).toMatchObject({ amount: "120.00", cashLeg: { amount: "840.00", currency: "LYD", rate: "7" } });
  });

  it("shows the money itself when it paid one invoice, not a figure worked back from its rounded value", () => {
    const cash = { ...allocation().cashTxn!, rateToMain: "0.142857142857143", amountDelta: "520.00" };
    const [one] = rowsOf({ direction: "SALE", allocations: [allocation({ amount: "74.29", amountMain: "74.29", cashTxn: cash })] });
    expect(one!.cashLeg!.amount).toBe("520.00");
    // Spread over two invoices, each one's share can only be worked out.
    const [shared] = rowsOf({
      direction: "SALE",
      allocations: [allocation({ amount: "74.29", amountMain: "74.29", cashTxn: { ...cash, _count: { invoiceAllocations: 2 } } })],
    });
    expect(shared!.cashLeg!.amount).toBe("520.03");
  });

  it("strips the ledger's sign from the displayed figure", () => {
    const [row] = rowsOf({ direction: "SALE", refunds: [refund()] });
    expect(row.amount).toBe("450.00");
    expect(row.amountMain).toBe("430.00");
  });
});

describe("settlementRows — references", () => {
  it("carries the voucher and the hand-recorded reference separately", () => {
    const [row] = rowsOf({ direction: "SALE", allocations: [allocation()] });
    expect(row).toMatchObject({ ref: "RV-00142", externalRef: "chq 88123", href: null });
    expect(row.account).toEqual(account);
  });

  it("links a credit note to its own page, on the right side of the app", () => {
    const [sale] = rowsOf({ direction: "SALE", creditNotes: [creditNote()] });
    const [purchase] = rowsOf({ direction: "PURCHASE", creditNotes: [creditNote()] });
    expect(sale.href).toBe("/invoices/cn1");
    expect(purchase.href).toBe("/invoices/purchases/cn1");
  });

  it("names a credit note by its permanent number, falling back to the draft handle", () => {
    const [numbered] = rowsOf({ direction: "SALE", creditNotes: [creditNote()] });
    expect(numbered.ref).toBe("CN-2026-0007");

    const [draft] = rowsOf({
      direction: "SALE",
      creditNotes: [creditNote({ number: null, status: "DRAFT" })],
    });
    expect(draft.ref).toBe("SI0009");
    expect(draft.status).toBe("DRAFT");
  });

  it("derives the return's chip from what happened to its money, never from its stored status", () => {
    // The stored status never leaves VALIDATED; a fully refunded note must not
    // keep reading "unpaid" on the invoice that raised it.
    const [partly] = rowsOf({
      direction: "SALE",
      creditNotes: [creditNote({ refundedAmount: "200.00" })],
    });
    expect(partly.status).toBe("PARTLY_REFUNDED");

    const [paid] = rowsOf({
      direction: "SALE",
      creditNotes: [creditNote({ refundedAmount: "450.00" })],
    });
    expect(paid.status).toBe("REFUNDED");

    const [absorbed] = rowsOf({
      direction: "SALE",
      creditNotes: [creditNote({ creditOpened: "0" })],
    });
    expect(absorbed.status).toBe("ABSORBED");

    // A return from before creditOpened existed: it opened nothing by the
    // ledger's account, yet cash went out against it under the old cap. Saying
    // "taken off what they owe" would hide money that left the drawer.
    const [legacy] = rowsOf({
      direction: "SALE",
      creditNotes: [creditNote({ creditOpened: "0", refundedAmount: "50.00" })],
    });
    expect(legacy.status).toBe("REFUNDED");
  });
});
