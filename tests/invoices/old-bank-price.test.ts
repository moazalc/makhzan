import { perMain } from "../helpers/rates";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { createReturn, getInvoiceCreditables, registerPayment } from "@/modules/invoices/service";
import { runChecks } from "@/lib/reconcile/run";

// Counter sales from when the dollar had a cash and a bank rate: a $100 part
// sold for 750 dinars by transfer (bank 7.5) while cash was 7. Nothing writes
// these any more, but clients hold them, and one can still come back.

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

async function oldTransferSale() {
  await prisma.currencyRate.create({
    data: { currency: "LYD", effectiveFrom: new Date(Date.now() - 60_000), rateToMain: perMain(7) },
  });
  const setup = await setupSale();
  const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 750 }]);
  await registerPayment({
    customerId: setup.customerId,
    accountId: setup.accountId,
    allocations: [{ invoiceId: invoice.id, amount: "750" }],
  });
  await prisma.invoiceLine.updateMany({ where: { invoiceId: invoice.id }, data: { bankPriced: true } });
  await prisma.invoice.update({
    where: { id: invoice.id },
    data: { priceRateType: "BANK", priceRate: dec("7.5"), bankRateDiffMain: dec("7.14") },
  });
  return { setup, invoice };
}

const measure = async () => (await runChecks(prisma)).find((r) => r.key === "main-measure")!.failures;

describe("an old bank-priced sale", () => {
  it("still passes the nightly check, and one that drifted does not", async () => {
    const { invoice } = await oldTransferSale();
    expect(await measure()).toEqual([]);
    await prisma.invoice.update({ where: { id: invoice.id }, data: { bankRateDiffMain: dec("7.17") } });
    expect(await measure()).toEqual([
      expect.objectContaining({ id: invoice.id, column: "bankRateDiffMain", expected: "7.14" }),
    ]);
  });

  it("a full return takes its bank rate difference back", async () => {
    const { setup, invoice } = await oldTransferSale();
    const [line] = await getInvoiceCreditables(invoice.id);
    const { note } = await createReturn({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line!.lineId, quantity: "1" }],
      refundAccountId: setup.accountId,
      refundAmount: "750",
    });
    expect(note.bankRateDiffMain?.toFixed(2)).toBe("7.14");
    expect(await measure()).toEqual([]);
  });
});
