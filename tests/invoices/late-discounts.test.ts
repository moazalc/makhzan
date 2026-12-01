import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { makeValidatedInvoice, reload, setupSale } from "../helpers/invoice-flow";
import { discountShareOf, invoiceRemaining, settledStatus } from "@/lib/invoice-remaining";
import {
  createReturn,
  getInvoiceCreditables,
  getReturnContext,
  giveDiscount,
  registerPayment,
  undoDiscount,
} from "@/modules/invoices/service";
import { runSalesMargin, type SalesMarginExtra } from "@/modules/invoices/reports";
import { getPartyStatement } from "@/modules/third-parties/statement";
import { resolvePeriod } from "@/lib/reports/period";
import type { ReportParams } from "@/modules/reports/types";

// ---------------------------------------------------------------------------
// Late discounts (#21). A customer billed 1000 pays 950 and is let off the
// other 50. The invoice keeps its total; the discount takes the 50 off what is
// owed, lowers the invoice's profit in the invoice's month, can be undone, and
// a later return gives back only what the goods actually cost the customer.
// ---------------------------------------------------------------------------

const D = (v: number) => dec(v);

describe("the share of a late discount a return gives back", () => {
  const invoice = (lateDiscount: number, returns: { total: number; lateDiscount: number }[] = []) => ({
    total: D(1000),
    lateDiscount: D(lateDiscount),
    creditNotes: returns.map((r) => ({ status: "VALIDATED", total: D(r.total), lateDiscount: D(r.lateDiscount) })),
  });

  it("is nothing without a discount", () => {
    expect(discountShareOf(D(1000), invoice(0)).isZero()).toBe(true);
  });

  it("gives back all of it for everything, half of it for half", () => {
    expect(discountShareOf(D(1000), invoice(50)).equals(D(50))).toBe(true);
    expect(discountShareOf(D(500), invoice(50)).equals(D(25))).toBe(true);
  });

  it("spreads what is left over the goods still held, so the order never matters", () => {
    // Half came back at 475 (25 of the 50 given back); the other half takes the rest.
    expect(discountShareOf(D(500), invoice(50, [{ total: 475, lateDiscount: 25 }])).equals(D(25))).toBe(true);
    // Half came back BEFORE the discount: the 50 now sits on the half still held.
    expect(discountShareOf(D(500), invoice(50, [{ total: 500, lateDiscount: 0 }])).equals(D(50))).toBe(true);
  });

  it("reads an invoice settled by payment and discount as paid", () => {
    expect(
      settledStatus({ total: D(1000), paidAmount: D(950), lateDiscount: D(50), creditNotes: [] }),
    ).toBe("PAID");
    expect(
      settledStatus({ total: D(1000), paidAmount: D(0), lateDiscount: D(50), creditNotes: [] }),
    ).toBe("PARTIALLY_PAID");
  });
});

async function remainingOf(invoiceId: string) {
  const invoice = await prisma.invoice.findUniqueOrThrow({
    where: { id: invoiceId },
    select: {
      total: true,
      paidAmount: true,
      lateDiscount: true,
      creditNotes: { select: { status: true, total: true, refundedAmount: true } },
    },
  });
  return invoiceRemaining(invoice);
}

async function receivableOf(customerId: string) {
  const row = await prisma.creditBalance.findFirst({
    where: { counterpartyId: customerId, currency: "LYD", direction: "RECEIVABLE" },
  });
  return row?.balance ?? D(0);
}

describe("giving a late discount", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("settles the invoice when the customer pays 950 and the rest is let off", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000 }]);

    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "950", discountRest: true }],
    });

    const after = await reload(invoice.id);
    expect(after.total.equals(D(1000))).toBe(true); // the invoice stays as issued
    expect(after.lateDiscount.equals(D(50))).toBe(true);
    expect(after.status).toBe("PAID");
    expect((await remainingOf(invoice.id)).isZero()).toBe(true);
    expect((await receivableOf(setup.customerId)).isZero()).toBe(true);
  });

  it("works before any payment, as an amount, and never past what is owed", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000 }]);

    await giveDiscount({ invoiceId: invoice.id, amount: "100", note: "Loyal customer" });
    expect((await remainingOf(invoice.id)).equals(D(900))).toBe(true);
    expect((await reload(invoice.id)).status).toBe("PARTIALLY_PAID");
    expect((await receivableOf(setup.customerId)).equals(D(900))).toBe(true);

    await expect(giveDiscount({ invoiceId: invoice.id, amount: "900.01" })).rejects.toMatchObject({
      code: "OVER_DISCOUNT",
    });
    // And a payment can no longer collect the discounted part.
    await expect(
      registerPayment({
        customerId: setup.customerId,
        accountId: setup.accountId,
        allocations: [{ invoiceId: invoice.id, amount: "1000" }],
      }),
    ).rejects.toMatchObject({ code: "OVER_PAYMENT" });
  });

  it("needs its own permission", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000 }]);
    await asUser(["invoices:read", "invoices:update"]);
    await expect(giveDiscount({ invoiceId: invoice.id, amount: "10" })).rejects.toThrow();
    await expect(
      registerPayment({
        customerId: setup.customerId,
        accountId: setup.accountId,
        allocations: [{ invoiceId: invoice.id, amount: "990", discountRest: true }],
      }),
    ).rejects.toThrow();
  });

  it("shows on the statement as its own line", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000 }]);
    await giveDiscount({ invoiceId: invoice.id, amount: "50" });

    const statement = await getPartyStatement({ partyId: setup.customerId });
    const lines = statement.blocks.flatMap((b) => b.lines);
    const discount = lines.find((l) => l.type === "DISCOUNT");
    expect(discount?.description).toContain(invoice.number!);
    expect(discount?.credit?.equals(D(50))).toBe(true);
  });
});

describe("undoing a late discount", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("puts every figure back and keeps both rows on the ledger", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000 }]);
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "950", discountRest: true }],
    });
    const discount = await prisma.invoiceDiscount.findFirstOrThrow({ where: { invoiceId: invoice.id } });

    await undoDiscount(discount.id);

    const after = await reload(invoice.id);
    expect(after.lateDiscount.isZero()).toBe(true);
    expect(after.status).toBe("PARTIALLY_PAID");
    expect((await remainingOf(invoice.id)).equals(D(50))).toBe(true);
    expect((await receivableOf(setup.customerId)).equals(D(50))).toBe(true);
    const entries = await prisma.creditEntry.findMany({ where: { type: "DISCOUNT" } });
    expect(entries).toHaveLength(2);
    await expect(undoDiscount(discount.id)).rejects.toMatchObject({ code: "DISCOUNT_ALREADY_UNDONE" });
  });

  it("is refused once a return has taken its share", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 2, unitPrice: 500 }]);
    const discount = await giveDiscount({ invoiceId: invoice.id, amount: "50" });
    const [line] = await getInvoiceCreditables(invoice.id);
    await createReturn({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line!.lineId, quantity: "1" }],
    });
    await expect(undoDiscount(discount.id)).rejects.toMatchObject({ code: "DISCOUNT_USED_BY_RETURN" });
  });
});

describe("a return after a late discount", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("gives back what was paid: 950, not 1000", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 2, unitPrice: 500 }]);
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "950", discountRest: true }],
    });

    const context = await getReturnContext(invoice.id);
    expect(Number(context.discountLeft)).toBe(50);
    expect(Number(context.heldValue)).toBe(1000);

    const [line] = await getInvoiceCreditables(invoice.id);
    const { note } = await createReturn({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line!.lineId, quantity: "2" }],
    });
    const after = await reload(note.id);
    expect(after.total.equals(D(950))).toBe(true);
    expect(after.lateDiscount.equals(D(50))).toBe(true);
    expect(after.creditOpened.equals(D(950))).toBe(true); // all of it is the customer's to have back
  });

  it("gives back half for half: 475", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 2, unitPrice: 500 }]);
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "950", discountRest: true }],
    });
    const [line] = await getInvoiceCreditables(invoice.id);
    const { note } = await createReturn({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line!.lineId, quantity: "1" }],
    });
    expect((await reload(note.id)).total.equals(D(475))).toBe(true);
  });
});

describe("profit after a late discount", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  const params = (): ReportParams<SalesMarginExtra> => {
    const today = new Date();
    const month = today.toISOString().slice(0, 7);
    const lastDay = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
    return {
      baseCurrency: "LYD",
      measureCurrency: "USD",
      period: resolvePeriod(
        { period: "custom", from: `${month}-01`, to: `${month}-${lastDay}` },
        { fiscalYearStartMonth: 1, timezone: "Africa/Tripoli", weekStartDay: 0 },
        today,
      ),
      previous: null,
      compare: "none",
      dimension: { key: "party", label: { en: "Customer", ar: "الزبون" }, chart: "grouped-bar" },
      filters: {},
      extra: { direction: "sale" },
      search: new URLSearchParams(),
      q: "",
    };
  };

  it("lowers the invoice's revenue by the discount, and a full return takes back exactly the rest", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 2, unitPrice: 500 }]);
    await giveDiscount({ invoiceId: invoice.id, amount: "50" });

    expect(Number((await runSalesMargin(params())).totals!.revenueBase)).toBe(950);

    const [line] = await getInvoiceCreditables(invoice.id);
    await createReturn({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line!.lineId, quantity: "2" }],
    });
    expect(Number((await runSalesMargin(params())).totals!.revenueBase)).toBe(0);
  });
});
