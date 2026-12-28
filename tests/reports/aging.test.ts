import { perMain } from "../helpers/rates";
import { summarizeAging } from "@/modules/reports/summaries";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { makeValidatedInvoice } from "../helpers/invoice-flow";
import {
  createCreditNote,
  validateCreditNote,
} from "@/modules/invoices/service";
import { runAging, type AgingExtra } from "@/modules/invoices/aging-report";
import type { ReportParams } from "@/modules/reports/types";
import { resolvePeriod, type PeriodSettings } from "@/lib/reports/period";

// ---------------------------------------------------------------------------
// Aging — who owes us, and how late.
//
// The DOCUMENT lens, not the ledger one: architecture §16 keeps those
// deliberately distinct, and "aging" universally means open documents.
//
// Three rules carry it:
//
//   R1  A position keeps its currency. Dinars and dollars are never added,
//       which is why the currency is a parameter rather than a column summed
//       across.
//   R6  Receivable never nets against payable. A party who is both customer and
//       vendor appears at FULL magnitude on both sides — netting is مقاصة, a
//       deliberate act with its own document, not an arithmetic convenience.
//   The outstanding figure comes from `invoiceRemaining`, the function the
//   payment paths already use. A fifth copy of that arithmetic is exactly how
//   the fourth one drifted.
// ---------------------------------------------------------------------------

const SETTINGS: PeriodSettings = { fiscalYearStartMonth: 1, timezone: "Africa/Tripoli", weekStartDay: 0 };
const on = (day: string) => new Date(`${day}T10:00:00.000Z`);

/** Aged as at 30 June 2026 — the period's end is the as-of date. */
function params(over: Partial<ReportParams<AgingExtra>> = {}): ReportParams<AgingExtra> {
  const period = resolvePeriod(
    { period: "custom", from: "2026-01-01", to: "2026-06-30" },
    SETTINGS,
    on("2026-06-30"),
  );
  return {
    measureCurrency: "USD",
    period,
    previous: null,
    compare: "none",
    dimension: null,
    filters: {},
    extra: { side: "receivable", currency: "LYD" },
    search: new URLSearchParams(),
    q: "",
    ...over,
  };
}

async function setup() {
  const [customer, product, warehouse] = await Promise.all([
    makeThirdParty(),
    makeProduct(),
    makeWarehouse(),
  ]);
  return { customerId: customer.id, productId: product.id, warehouseId: warehouse.id };
}

/** A validated sale of `amount`, due on `dueDay`. */
async function owe(
  s: { customerId: string; productId: string },
  {
    amount,
    dueDay,
    currency = "LYD",
    paid = 0,
  }: { amount: number; dueDay: string; currency?: "LYD" | "USD"; paid?: number },
) {
  const { invoice } = await makeValidatedInvoice(
    s,
    [{ quantity: 1, unitPrice: amount }],
    currency,
  );
  await prisma.invoice.update({
    where: { id: invoice.id },
    data: {
      date: on("2026-01-15"),
      dueDate: on(dueDay),
      ...(paid ? { paidAmount: paid, status: "PARTIALLY_PAID" } : {}),
    },
  });
  return invoice;
}

const num = (v: string) => Number(v);
const bucketsOf = (row: {
  current: string;
  d1to30: string;
  d31to60: string;
  d61to90: string;
  d90plus: string;
}) => [row.current, row.d1to30, row.d31to60, row.d61to90, row.d90plus].map(num);

describe("aging — buckets", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("puts a not-yet-due invoice in current", async () => {
    const s = await setup();
    await owe(s, { amount: 100, dueDay: "2026-07-15" });

    const result = await runAging(params());
    expect(bucketsOf(result.rows[0])).toEqual([100, 0, 0, 0, 0]);
  });

  it("puts an invoice due today in current, not one day late", async () => {
    // The boundary everybody gets wrong. Due today is not overdue.
    const s = await setup();
    await owe(s, { amount: 100, dueDay: "2026-06-30" });

    const result = await runAging(params());
    expect(bucketsOf(result.rows[0])).toEqual([100, 0, 0, 0, 0]);
  });

  it("sorts each invoice into the bucket its lateness falls in", async () => {
    const s = await setup();
    await owe(s, { amount: 10, dueDay: "2026-06-20" }); // 10 days
    await owe(s, { amount: 20, dueDay: "2026-05-20" }); // 41 days
    await owe(s, { amount: 40, dueDay: "2026-04-20" }); // 71 days
    await owe(s, { amount: 80, dueDay: "2026-01-20" }); // 161 days

    const result = await runAging(params());
    expect(bucketsOf(result.rows[0])).toEqual([0, 10, 20, 40, 80]);
    expect(num(result.rows[0].total)).toBe(150);
  });

  it("puts a 30-day-late invoice in 1–30 and a 31-day-late one in 31–60", async () => {
    // The bucket edges themselves, which is where an off-by-one hides.
    const s = await setup();
    await owe(s, { amount: 30, dueDay: "2026-05-31" }); // exactly 30
    await owe(s, { amount: 31, dueDay: "2026-05-30" }); // exactly 31

    const result = await runAging(params());
    expect(bucketsOf(result.rows[0])).toEqual([0, 30, 31, 0, 0]);
  });

  it("ages from the invoice date when no due date was ever set", async () => {
    // dueDate is nullable and in practice often unset. Dropping those invoices
    // would understate what is owed; treating them as current would hide the
    // oldest debts in the business.
    const s = await setup();
    const invoice = await owe(s, { amount: 100, dueDay: "2026-06-01" });
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { dueDate: null, date: on("2026-01-10") },
    });

    const result = await runAging(params());
    // 171 days from 10 January.
    expect(bucketsOf(result.rows[0])).toEqual([0, 0, 0, 0, 100]);
    expect(result.meta.agedFromInvoiceDate).toBe(1);
  });
});

describe("aging — what counts as outstanding", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("reports what is left after a part payment", async () => {
    const s = await setup();
    await owe(s, { amount: 100, dueDay: "2026-05-01", paid: 40 });

    const result = await runAging(params());
    expect(num(result.rows[0].total)).toBe(60);
  });

  it("lets a credit note reduce the invoice rather than appear as its own aged row", async () => {
    // A return is not a debt somebody owes us late.
    const s = await setup();
    const invoice = await owe(s, { amount: 100, dueDay: "2026-05-01" });
    const lines = await prisma.invoiceLine.findMany({ where: { invoiceId: invoice.id } });
    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: lines[0].id, quantity: "1" }],
    });
    await validateCreditNote(note.id);

    const result = await runAging(params());
    expect(result.rows).toHaveLength(0);
  });

  it("excludes a fully settled invoice", async () => {
    const s = await setup();
    const invoice = await owe(s, { amount: 100, dueDay: "2026-05-01" });
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { paidAmount: 100, status: "PAID" },
    });

    expect((await runAging(params())).rows).toHaveLength(0);
  });

  it("excludes a draft invoice", async () => {
    const s = await setup();
    const invoice = await owe(s, { amount: 100, dueDay: "2026-05-01" });
    await prisma.invoice.update({ where: { id: invoice.id }, data: { status: "DRAFT" } });

    expect((await runAging(params())).rows).toHaveLength(0);
  });

  it("excludes an invoice raised after the as-of date", async () => {
    // Aging is a position at a moment; a document that did not exist yet is
    // not part of it.
    const s = await setup();
    const invoice = await owe(s, { amount: 100, dueDay: "2026-08-01" });
    await prisma.invoice.update({ where: { id: invoice.id }, data: { date: on("2026-07-15") } });

    expect((await runAging(params())).rows).toHaveLength(0);
  });
});

describe("aging — R1: a position keeps its currency", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
    await prisma.currencyRate.create({
      data: { currency: "LYD", effectiveFrom: on("2020-01-01"), rateToMain: perMain(5) },
    });
  });

  it("never adds two currencies into one figure", async () => {
    const s = await setup();
    await owe(s, { amount: 100, dueDay: "2026-05-01" });
    await owe(s, { amount: 100, dueDay: "2026-05-01", currency: "USD" });

    const lyd = await runAging(params());
    expect(num(lyd.rows[0].total)).toBe(100);

    const usd = await runAging(params({ extra: { side: "receivable", currency: "USD" } }));
    expect(num(usd.rows[0].total)).toBe(100);
  });

  it("says which currencies actually have something outstanding", async () => {
    // Otherwise a reader looking at the LYD view has no way to know a dollar
    // debt exists at all.
    const s = await setup();
    await owe(s, { amount: 100, dueDay: "2026-05-01" });
    await owe(s, { amount: 100, dueDay: "2026-05-01", currency: "USD" });

    const result = await runAging(params());
    expect(result.meta.currencies).toEqual(expect.arrayContaining(["LYD", "USD"]));
  });
});

describe("aging — R6: receivable never nets against payable", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("shows a party who is both customer and vendor at full magnitude on both sides", async () => {
    // Netting is مقاصة — a deliberate act with its own document, not an
    // arithmetic convenience a report may apply on somebody's behalf.
    const s = await setup();
    await owe(s, { amount: 100, dueDay: "2026-05-01" });

    // The same party, owed money by us.
    const purchase = await makeValidatedInvoice(s, [{ quantity: 1, unitPrice: 70 }]);
    await prisma.invoice.update({
      where: { id: purchase.invoice.id },
      data: { direction: "PURCHASE", date: on("2026-01-15"), dueDate: on("2026-05-01") },
    });

    const receivable = await runAging(params());
    expect(num(receivable.rows[0].total)).toBe(100);

    const payable = await runAging(params({ extra: { side: "payable", currency: "LYD" } }));
    expect(num(payable.rows[0].total)).toBe(70);
  });
});

describe("aging — totals", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("totals each bucket down the column and ranks parties by what they owe", async () => {
    const s = await setup();
    const other = await makeThirdParty();
    await owe(s, { amount: 100, dueDay: "2026-05-01" });
    await owe({ ...s, customerId: other.id }, { amount: 250, dueDay: "2026-06-25" });

    const result = await runAging(params());
    expect(result.rows.map((r) => num(r.total))).toEqual([250, 100]);
    expect(num(result.totals!.total)).toBe(350);
    expect(bucketsOf(result.totals!)).toEqual([0, 250, 100, 0, 0]);
    // The search box's totals, recomputed from rows, agree with the query's.
    expect(summarizeAging(result.rows)).toEqual(result.totals);
  });
});
