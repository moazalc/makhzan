import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../../helpers/db";
import { asSuperAdmin } from "../../helpers/auth";
import { setJournalMode } from "../../helpers/ledger";
import { makeValidatedInvoice, setupSale } from "../../helpers/invoice-flow";
import { activeFor, openFailures } from "./helpers";
import { giveDiscount, registerPayment } from "@/modules/invoices/service";
import { correctExchangeRate } from "@/modules/money/service";

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await setJournalMode("SHADOW");
});

const D = (v: string | number) => new Prisma.Decimal(v);

describe("rate corrections", () => {
  it("a cash-rate correction reposts the invoice, its discount and its payment", async () => {
    const setup = await setupSale({ openingBalance: 1000 });
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 500 }]);
    await giveDiscount({ invoiceId: invoice.id, amount: "50" });
    await registerPayment({ customerId: setup.customerId, accountId: setup.accountId, allocations: [{ invoiceId: invoice.id, amount: "200" }] });
    const inv = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    const discount = await prisma.invoiceDiscount.findFirstOrThrow();
    const alloc = await prisma.paymentAllocation.findFirstOrThrow();
    const before = {
      invoice: await activeFor("INVOICE", inv.id),
      discount: await activeFor("INVOICE_DISCOUNT", discount.id),
      payment: await activeFor("PAYMENT", alloc.cashTxnId),
    };

    await correctExchangeRate({ id: inv.usdRateId!, rateToBase: "4", note: "typo" });

    const after = {
      invoice: await activeFor("INVOICE", inv.id),
      discount: await activeFor("INVOICE_DISCOUNT", discount.id),
      payment: await activeFor("PAYMENT", alloc.cashTxnId),
    };
    for (const k of ["invoice", "discount", "payment"] as const) {
      expect(after[k]).not.toBe(before[k]);
      expect(await prisma.journalEntry.count({ where: { reversesId: before[k] } })).toBe(1);
    }
    // 500 LYD at the corrected 4 = 125.00 USD.
    const receivable = await prisma.journalLine.findFirstOrThrow({
      where: { entryId: after.invoice, account: { systemKey: "receivables" } },
    });
    expect(receivable.debitUsd.toFixed(2)).toBe(D(125).toFixed(2));
    expect(await openFailures()).toEqual([]);
  });
});
