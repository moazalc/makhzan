import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { makeValidatedInvoice, reload, setupSale } from "../helpers/invoice-flow";
import { InvoiceError, registerPayment } from "@/modules/invoices/service";
import { ForbiddenError } from "@/lib/rbac/enforce";

// ---------------------------------------------------------------------------
// Payment invariants (architecture §15). The rules under test:
//   • `paidAmount`/status are DERIVED from allocations, never set by hand.
//   • One real cash movement can be split across several open invoices, and the
//     split must never exceed what each invoice still owes.
//   • Every payment moves cash AND settles the الآجل receivable, atomically.
// An over-allocation that slipped through would show an invoice as paid while
// the money was never received — the worst failure mode in the module.
// ---------------------------------------------------------------------------

async function cashBalance(accountId: string) {
  const row = await prisma.bankAccount.findUniqueOrThrow({
    where: { id: accountId },
    select: { balance: true },
  });
  return row.balance;
}

async function receivable(customerId: string, currency: "LYD" | "USD" = "LYD") {
  const row = await prisma.creditBalance.findUnique({
    where: {
      counterpartyId_currency_direction: {
        counterpartyId: customerId,
        currency,
        direction: "RECEIVABLE",
      },
    },
    select: { balance: true },
  });
  return row?.balance ?? null;
}

/** Sum of allocations against an invoice — what paidAmount must always equal. */
async function allocatedTotal(invoiceId: string) {
  const rows = await prisma.paymentAllocation.findMany({
    where: { invoiceId },
    select: { amount: true },
  });
  return rows.reduce((total, row) => total.plus(row.amount), new Prisma.Decimal(0));
}

describe("invoice payments", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("a full payment marks the invoice PAID and clears the receivable", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 200 }]);

    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "200" }],
    });

    const after = await reload(invoice.id);
    expect(after.status).toBe("PAID");
    expect(after.paidAmount.equals(dec(200))).toBe(true);
    expect((await cashBalance(setup.accountId)).equals(dec(200))).toBe(true);
    expect((await receivable(setup.customerId))?.equals(dec(0))).toBe(true);
  });

  it("a partial payment marks it PARTIALLY_PAID and leaves the remainder owed", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 200 }]);

    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "75" }],
    });

    const after = await reload(invoice.id);
    expect(after.status).toBe("PARTIALLY_PAID");
    expect(after.paidAmount.equals(dec(75))).toBe(true);
    expect((await receivable(setup.customerId))?.equals(dec(125))).toBe(true);
  });

  it("paidAmount always equals the sum of allocations across several payments", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 300 }]);

    for (const amount of ["100", "50", "150"]) {
      await registerPayment({
        customerId: setup.customerId,
        accountId: setup.accountId,
        allocations: [{ invoiceId: invoice.id, amount }],
      });
    }

    const after = await reload(invoice.id);
    expect(after.paidAmount.equals(await allocatedTotal(invoice.id))).toBe(true);
    expect(after.paidAmount.equals(dec(300))).toBe(true);
    expect(after.status).toBe("PAID");
    expect(await prisma.paymentAllocation.count({ where: { invoiceId: invoice.id } })).toBe(3);
  });

  it("splits ONE cash movement across several invoices", async () => {
    // The multi-invoice payment feature: a customer pays 250 against two
    // invoices. There must be exactly one cash row, with two allocations.
    const setup = await setupSale();
    const first = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 100 }]);
    const second = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 200 }]);

    const cashTxn = await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [
        { invoiceId: first.invoice.id, amount: "100" },
        { invoiceId: second.invoice.id, amount: "150" },
      ],
    });

    expect(cashTxn.amountDelta.equals(dec(250))).toBe(true);
    expect(await prisma.accountTransaction.count({ where: { type: "INVOICE_PAYMENT_IN" } })).toBe(1);

    const allocations = await prisma.paymentAllocation.findMany({ where: { cashTxnId: cashTxn.id } });
    expect(allocations).toHaveLength(2);

    expect((await reload(first.invoice.id)).status).toBe("PAID");
    const secondAfter = await reload(second.invoice.id);
    expect(secondAfter.status).toBe("PARTIALLY_PAID");
    expect(secondAfter.paidAmount.equals(dec(150))).toBe(true);

    // 300 owed originally, 250 paid.
    expect((await receivable(setup.customerId))?.equals(dec(50))).toBe(true);
  });

  it("refuses to allocate more than an invoice still owes", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 100 }]);

    await expect(
      registerPayment({
        customerId: setup.customerId,
        accountId: setup.accountId,
        allocations: [{ invoiceId: invoice.id, amount: "100.01" }],
      }),
    ).rejects.toThrow(InvoiceError);

    const after = await reload(invoice.id);
    expect(after.paidAmount.equals(dec(0))).toBe(true);
    expect(after.status).toBe("VALIDATED");
    expect((await cashBalance(setup.accountId)).equals(dec(0))).toBe(true);
    expect(await prisma.paymentAllocation.count()).toBe(0);
  });

  it("refuses to over-pay an already partially-paid invoice", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 100 }]);
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "60" }],
    });

    await expect(
      registerPayment({
        customerId: setup.customerId,
        accountId: setup.accountId,
        allocations: [{ invoiceId: invoice.id, amount: "41" }],
      }),
    ).rejects.toThrow(InvoiceError);

    const after = await reload(invoice.id);
    expect(after.paidAmount.equals(dec(60))).toBe(true);
    expect(after.paidAmount.equals(await allocatedTotal(invoice.id))).toBe(true);
  });

  it("is atomic: a bad SECOND allocation rolls back the first and the cash row", async () => {
    // The invariant a partial write would break: money recorded as received
    // against one invoice while the payment as a whole never happened.
    const setup = await setupSale();
    const good = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 100 }]);
    const other = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 100 }]);

    await expect(
      registerPayment({
        customerId: setup.customerId,
        accountId: setup.accountId,
        allocations: [
          { invoiceId: good.invoice.id, amount: "100" }, // fine on its own
          { invoiceId: other.invoice.id, amount: "500" }, // over-allocated
        ],
      }),
    ).rejects.toThrow(InvoiceError);

    expect((await reload(good.invoice.id)).paidAmount.equals(dec(0))).toBe(true);
    expect((await reload(good.invoice.id)).status).toBe("VALIDATED");
    expect(await prisma.paymentAllocation.count()).toBe(0);
    expect(await prisma.accountTransaction.count({ where: { type: "INVOICE_PAYMENT_IN" } })).toBe(0);
    expect((await cashBalance(setup.accountId)).equals(dec(0))).toBe(true);
    // Both receivables still stand at their full amount.
    expect((await receivable(setup.customerId))?.equals(dec(200))).toBe(true);
  });

  it("refuses to pay a DRAFT invoice", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup);
    // Force it back to draft to simulate an unvalidated target.
    await prisma.invoice.update({ where: { id: invoice.id }, data: { status: "DRAFT" } });

    await expect(
      registerPayment({
        customerId: setup.customerId,
        accountId: setup.accountId,
        allocations: [{ invoiceId: invoice.id, amount: "10" }],
      }),
    ).rejects.toThrow(InvoiceError);
    expect(await prisma.paymentAllocation.count()).toBe(0);
  });

  // Phase 3.5 §3.5.7 REPLACED the old CURRENCY_MISMATCH block here. Paying a
  // dinar invoice out of a dollar account is a thing this business does; what
  // the app owes the user is an explicit rate, not a refusal.
  it("refuses a cross-currency payment that arrives without a rate", async () => {
    const setup = await setupSale({ currency: "LYD" });
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 100 }], "LYD");
    const usdSetup = await setupSale({ currency: "USD" });

    await expect(
      registerPayment({
        customerId: setup.customerId,
        accountId: usdSetup.accountId, // USD account, LYD invoice, no rate
        allocations: [{ invoiceId: invoice.id, amount: "100" }],
      }),
    ).rejects.toMatchObject({ code: "RATE_REQUIRED" });
  });

  it("rejects an unknown account", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup);
    await expect(
      registerPayment({
        customerId: setup.customerId,
        accountId: "nope",
        allocations: [{ invoiceId: invoice.id, amount: "10" }],
      }),
    ).rejects.toThrow(InvoiceError);
  });

  it("requires invoices:update", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup);

    await asUser(["invoices:read", "invoices:create"]);
    await expect(
      registerPayment({
        customerId: setup.customerId,
        accountId: setup.accountId,
        allocations: [{ invoiceId: invoice.id, amount: "10" }],
      }),
    ).rejects.toThrow(ForbiddenError);
    expect(await prisma.paymentAllocation.count()).toBe(0);
  });
});
