import { describe, expect, it } from "vitest";
import {
  landedCostPaymentRows,
  type LandedCostPaymentInput,
} from "@/modules/invoices/landed-cost-payments";

// ---------------------------------------------------------------------------
// The landed-cost payments table's row shaping. A payment on a shipment settles
// ONE cost, and settles it in one of two ways — cash out of an account, or the
// vendor fronting it onto their آجل. The table shows both in one column, so the
// branch that decides which link a row carries is worth proving.
// ---------------------------------------------------------------------------

const cash = (over: Partial<LandedCostPaymentInput> = {}): LandedCostPaymentInput => ({
  id: "p1",
  paidBy: "CASH",
  lineLabel: "Sea freight",
  amountMain: "200.00",
  lineAmount: "200.00",
  lineCurrency: "USD",
  perMain: "1",
  date: new Date("2026-03-12T00:00:00Z"),
  accountId: "acc1",
  accountName: "الوحدة",
  accountNameEn: "Wahda Bank",
  accountCurrency: "USD",
  ref: "PV-00301",
  externalRef: "chq 4471",
  cashAmount: "200.00",
  vendorId: null,
  vendorName: null,
  ...over,
});

const vendorPaid = (over: Partial<LandedCostPaymentInput> = {}): LandedCostPaymentInput => ({
  ...cash(),
  id: "p2",
  paidBy: "VENDOR",
  accountId: null,
  accountName: null,
  accountNameEn: null,
  accountCurrency: null,
  ref: null,
  externalRef: null,
  cashAmount: null,
  vendorId: "v1",
  vendorName: "Al Nour Shipping",
  ...over,
});

describe("landedCostPaymentRows", () => {
  it("links a cash payment to the account it left", () => {
    const [row] = landedCostPaymentRows([cash()]);
    expect(row.kind).toBe("PAYMENT");
    expect(row.party).toEqual({
      href: "/banking/acc1",
      name: "الوحدة",
      nameEn: "Wahda Bank",
    });
  });

  it("links a vendor-paid cost to the vendor instead", () => {
    const [row] = landedCostPaymentRows([vendorPaid()]);
    expect(row.kind).toBe("VENDOR");
    expect(row.party).toEqual({
      href: "/third-parties/v1",
      name: "Al Nour Shipping",
      nameEn: null,
    });
    // A credit entry carries no reference of its own.
    expect(row.ref).toBeNull();
  });

  it("keeps both figures: what was settled, and what it was worth in dollars", () => {
    const [row] = landedCostPaymentRows([
      cash({ lineAmount: "1500.00", lineCurrency: "LYD", amountMain: "200.00", perMain: "7.5" }),
    ]);
    expect(row).toMatchObject({ amount: "1500.00", currency: "LYD", amountMain: "200.00", perMain: "7.5" });
  });

  it("names the cost it settled, and tolerates a legacy document-level row", () => {
    const [scoped] = landedCostPaymentRows([cash()]);
    expect(scoped.costLabel).toBe("Sea freight");

    const [legacy] = landedCostPaymentRows([cash({ lineLabel: null })]);
    expect(legacy.costLabel).toBeNull();
  });
});

describe("landedCostPaymentRows — the cash leg", () => {
  it("stays quiet when the account is in the cost's own currency", () => {
    const [row] = landedCostPaymentRows([cash()]);
    expect(row.cashLeg).toBeNull();
  });

  it("shows what actually left the account when it is in a third currency", () => {
    // A dollar freight bill settled out of the dinar account: the row explains
    // only half of itself without saying 1,880 LYD went out.
    const [row] = landedCostPaymentRows([
      cash({ accountCurrency: "LYD", cashAmount: "1880.00" }),
    ]);
    expect(row.cashLeg).toEqual({ amount: "1880.00", currency: "LYD" });
  });

  it("never shows one on a vendor-paid row — no cash moved at all", () => {
    const [row] = landedCostPaymentRows([vendorPaid({ accountCurrency: "LYD" })]);
    expect(row.cashLeg).toBeNull();
  });
});
