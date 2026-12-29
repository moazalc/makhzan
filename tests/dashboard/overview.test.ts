import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import {
  getOpenInvoiceSummary,
  getOpenOrderSummary,
  listOverdueInvoices,
} from "@/modules/invoices/service";
import {
  getCashFlowThisMonth,
  listAccountsBelowThreshold,
} from "@/modules/banking/service";

// ---------------------------------------------------------------------------
// The dashboard aggregates (2026-08-18 rework). Every one of these exists to
// answer "what has to be done today", so what is worth testing is the JUDGEMENT
// each of them makes, not that it can count:
//
//   • "Overdue" honours `AppSettings.overdueInvoiceAlertDays`. Before this it
//     was hardcoded to `dueDate < now`, so a setting the admin had configured
//     did nothing and an invoice an hour late already shouted.
//   • Aging buckets are measured from the END of that grace period, so the two
//     numbers can never disagree about whether one invoice is late.
//   • Month-to-date cash EXCLUDES transfers between our own accounts. Counting
//     both legs inflates income and expenditure by the same amount and leaves a
//     net that looks correct — the worst kind of wrong.
//   • A low account is one at or below its SOFT threshold, not its hard floor.
// ---------------------------------------------------------------------------

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
const rand = () => Math.random().toString(36).slice(2, 8);

async function anInvoice(opts: {
  dueDate: Date | null;
  total: string;
  paid?: string;
  direction?: "SALE" | "PURCHASE";
}) {
  const party = await makeThirdParty();
  const n = rand();
  return prisma.invoice.create({
    data: {
      ref: `SI-${n}`,
      number: `INV-${n}`,
      direction: opts.direction ?? "SALE",
      type: "INVOICE",
      status: opts.paid && Number(opts.paid) > 0 ? "PARTIALLY_PAID" : "VALIDATED",
      customerId: party.id,
      currency: "LYD",
      subtotal: dec(opts.total),
      total: dec(opts.total),
      paidAmount: dec(opts.paid ?? "0"),
      dueDate: opts.dueDate,
    },
  });
}

async function anAccount(balance: string, threshold: string | null) {
  const n = rand();
  return prisma.bankAccount.create({
    data: {
      ref: `A-${n}`,
      name: `صندوق ${n}`,
      currency: "LYD",
      balance: dec(balance),
      minThreshold: threshold === null ? null : dec(threshold),
    },
  });
}

describe("open invoice summary", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("does not call an invoice overdue inside the configured grace period", async () => {
    await prisma.appSettings.create({ data: { id: "app", overdueInvoiceAlertDays: 5 } });
    // Three days past due, and the company allows five.
    await anInvoice({ dueDate: daysAgo(3), total: "100" });

    const { sale } = await getOpenInvoiceSummary();
    expect(sale[0].count).toBe(1);
    expect(sale[0].overdue).toBe(0);
    expect(sale[0].aging.current.toString()).toBe("100");
  });

  it("counts it once the grace period has run out", async () => {
    await prisma.appSettings.create({ data: { id: "app", overdueInvoiceAlertDays: 5 } });
    await anInvoice({ dueDate: daysAgo(9), total: "100" });

    const { sale, graceDays } = await getOpenInvoiceSummary();
    expect(graceDays).toBe(5);
    expect(sale[0].overdue).toBe(1);
    expect(sale[0].overdueAmount.toString()).toBe("100");
    // 9 days late minus 5 days of grace = 4 days into the first bucket.
    expect(sale[0].aging.d30.toString()).toBe("100");
  });

  it("agrees with the chase list at the exact moment an invoice goes late", async () => {
    // The default grace is 1 day, and this invoice is a day and a half old.
    // Judged by a rounded day count the summary would say "not yet" while the
    // chase list said "call them" — one number contradicting the other on the
    // same screen, for most of every invoice's second day.
    await anInvoice({ dueDate: new Date(Date.now() - 1.5 * DAY), total: "100" });

    const { sale } = await getOpenInvoiceSummary();
    const chase = await listOverdueInvoices("SALE", 5);
    expect(sale[0].overdue).toBe(chase.length);
    expect(sale[0].overdue).toBe(1);
    expect(sale[0].aging.current.toString()).toBe("0");
  });

  it("buckets by age and counts only the unpaid balance", async () => {
    await anInvoice({ dueDate: daysAgo(10), total: "100", paid: "40" });
    await anInvoice({ dueDate: daysAgo(45), total: "200" });
    await anInvoice({ dueDate: daysAgo(200), total: "300" });

    const { sale } = await getOpenInvoiceSummary();
    const b = sale[0];
    expect(b.aging.d30.toString()).toBe("60");
    expect(b.aging.d60.toString()).toBe("200");
    expect(b.aging.d90.toString()).toBe("300");
    expect(b.outstanding.toString()).toBe("560");
  });

  it("treats an invoice with no due date as never overdue", async () => {
    await anInvoice({ dueDate: null, total: "500" });

    const { sale } = await getOpenInvoiceSummary();
    expect(sale[0].overdue).toBe(0);
    expect(sale[0].aging.current.toString()).toBe("500");
  });

  it("keeps sales and purchases apart", async () => {
    await anInvoice({ dueDate: daysAgo(90), total: "100" });
    await anInvoice({ dueDate: daysAgo(90), total: "70", direction: "PURCHASE" });

    const { sale, purchase } = await getOpenInvoiceSummary();
    expect(sale[0].outstanding.toString()).toBe("100");
    expect(purchase[0].outstanding.toString()).toBe("70");
  });
});

describe("the chase list", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("returns the oldest debt first and skips anything inside the grace period", async () => {
    await prisma.appSettings.create({ data: { id: "app", overdueInvoiceAlertDays: 2 } });
    await anInvoice({ dueDate: daysAgo(1), total: "10" }); // still in grace
    await anInvoice({ dueDate: daysAgo(30), total: "20" });
    await anInvoice({ dueDate: daysAgo(90), total: "30" });

    const rows = await listOverdueInvoices("SALE", 5);
    expect(rows).toHaveLength(2);
    expect(rows[0].balance).toBe("30");
    expect(rows[0].daysLate).toBeGreaterThanOrEqual(89);
    expect(rows[1].balance).toBe("20");
  });
});

describe("what an open invoice still owes", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("takes late discounts and returns off, and drops one with nothing left", async () => {
    const invoice = await anInvoice({ dueDate: daysAgo(30), total: "100", paid: "10" });
    await prisma.invoice.update({ where: { id: invoice.id }, data: { lateDiscount: dec("15") } });
    const settled = await anInvoice({ dueDate: daysAgo(30), total: "50" });
    const returned = (of: { id: string; customerId: string }, total: string) =>
      prisma.invoice.create({
        data: {
          ref: `CN-${rand()}`, direction: "SALE", type: "CREDIT_NOTE", status: "VALIDATED", customerId: of.customerId,
          currency: "LYD", subtotal: dec(total), total: dec(total), creditsInvoiceId: of.id,
        },
      });
    await returned(invoice, "25");
    await returned(settled, "50");

    const { sale } = await getOpenInvoiceSummary();
    expect(sale).toHaveLength(1);
    expect([sale[0].count, String(sale[0].outstanding)]).toEqual([1, "50"]);
    expect((await listOverdueInvoices("SALE", 5)).find((r) => r.id === invoice.id)?.balance).toBe("50");
  });
});

describe("orders awaiting movement", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("counts only CONFIRMED orders — a draft commits nothing", async () => {
    const party = await makeThirdParty();
    const product = await makeProduct();
    const order = (status: "DRAFT" | "CONFIRMED" | "DELIVERED", direction: "SALE" | "PURCHASE") =>
      prisma.order.create({
        data: {
          ref: `O-${rand()}`,
          direction,
          status,
          customerId: party.id,
          currency: "LYD",
          lines: { create: [{ productId: product.id, description: "part", quantity: dec("2"), unitPrice: dec("5") }] },
        },
      });

    await order("DRAFT", "SALE");
    await order("CONFIRMED", "SALE");
    await order("DELIVERED", "SALE");
    await order("CONFIRMED", "PURCHASE");
    await order("CONFIRMED", "PURCHASE");
    // Everything on this one has arrived: it stays CONFIRMED, but nothing waits.
    const arrived = await order("CONFIRMED", "PURCHASE");
    const warehouse = await makeWarehouse();
    await prisma.receipt.create({
      data: {
        ref: `R-${rand()}`,
        status: "VALIDATED",
        orderId: arrived.id,
        lines: { create: [{ productId: product.id, warehouseId: warehouse.id, quantity: dec("2") }] },
      },
    });

    const summary = await getOpenOrderSummary();
    expect(summary.sale.count).toBe(1);
    expect(summary.purchase.count).toBe(2);
    expect(summary.purchase.oldest).toBeInstanceOf(Date);
  });
});

describe("accounts running low", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("lists accounts at or below their threshold, worst first", async () => {
    await anAccount("500", "100"); // comfortable
    await anAccount("100", "100"); // exactly on it — counts
    await anAccount("10", "100"); // deep below
    await anAccount("1", null); // no threshold set: an empty till, not an alert

    const rows = await listAccountsBelowThreshold();
    expect(rows.map((r) => r.balance)).toEqual(["10", "100"]);
  });
});

describe("cash flow this month", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("sums the main-currency column and ignores transfers between our own accounts", async () => {
    const account = await anAccount("0", null);
    const row = (
      type: "INVOICE_PAYMENT_IN" | "EXPENSE" | "TRANSFER_IN" | "TRANSFER_OUT",
      base: string,
    ) =>
      prisma.accountTransaction.create({
        data: {
          accountId: account.id,
          type,
          amountDelta: dec(base),
          amountDeltaMain: dec(base),
          balanceAfter: dec("0"),
          valueDate: new Date(),
        },
      });

    await row("INVOICE_PAYMENT_IN", "1000");
    await row("EXPENSE", "-250");
    // Same money, moved between our own tills. Counted, it would add 800 to
    // both sides and leave the net unchanged — believable, and wrong.
    await row("TRANSFER_IN", "800");
    await row("TRANSFER_OUT", "-800");

    const flow = await getCashFlowThisMonth();
    expect(flow.inflow).toBe("1000");
    expect(flow.outflow).toBe("250");
    expect(flow.net).toBe("750");
  });

  // A reversal keeps its original's type, so one type can hold rows of both
  // signs. When the original fell in an EARLIER month, the reversal has nothing
  // to cancel against this month and is money out in its own right. Netting the
  // type first used to swallow the real 3000 receipt beside it and file the
  // whole MANUAL_IN group under "out".
  it("counts each row by its own sign when a reversal's original is from an earlier month", async () => {
    const account = await anAccount("0", null);
    const row = (base: string, valueDate: Date, reversalOfId?: string) =>
      prisma.accountTransaction.create({
        data: {
          accountId: account.id,
          type: "MANUAL_IN",
          amountDelta: dec(base),
          amountDeltaMain: dec(base),
          balanceAfter: dec("0"),
          valueDate,
          reversalOfId,
        },
      });

    const lastMonth = await row("7920", daysAgo(40));
    await row("-7920", new Date(), lastMonth.id);
    await row("3000", new Date());

    const flow = await getCashFlowThisMonth();
    expect(flow.inflow).toBe("3000");
    expect(flow.outflow).toBe("7920");
    expect(flow.net).toBe("-4920");
  });

  it("ignores what happened before this month", async () => {
    const account = await anAccount("0", null);
    await prisma.accountTransaction.create({
      data: {
        accountId: account.id,
        type: "INVOICE_PAYMENT_IN",
        amountDelta: dec("999"),
        amountDeltaMain: dec("999"),
        balanceAfter: dec("0"),
        valueDate: daysAgo(70),
      },
    });

    const flow = await getCashFlowThisMonth();
    expect(flow.inflow).toBe("0");
  });
});
