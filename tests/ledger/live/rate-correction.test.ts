import { beforeEach, describe, expect, it } from "vitest";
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

describe("rate corrections", () => {
  it("leaves every posted entry as it is", async () => {
    const setup = await setupSale({ openingBalance: 1000 });
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 500 }]);
    await giveDiscount({ invoiceId: invoice.id, amount: "50" });
    await registerPayment({ customerId: setup.customerId, accountId: setup.accountId, allocations: [{ invoiceId: invoice.id, amount: "200" }] });
    const inv = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    const before = await activeFor("INVOICE", inv.id);
    const entries = await prisma.journalEntry.count();

    await correctExchangeRate({ id: inv.rateId!, rate: "4", per: "main", note: "typo" });

    expect(await activeFor("INVOICE", inv.id)).toBe(before);
    expect(await prisma.journalEntry.count()).toBe(entries);
    expect(await openFailures()).toEqual([]);
  });
});
