import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { setJournalMode } from "../helpers/ledger";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { runChecks } from "@/lib/reconcile/run";
import { JOURNAL_CHECKS } from "@/lib/reconcile/journal";
import { postPartyOpeningBalance } from "@/modules/banking/manual";
import { createPartySettlement } from "@/modules/banking/settlements";
import { registerPayment } from "@/modules/invoices/service";

// Money and set-offs that used to leave an invoice looking unpaid, or could not
// be entered at all (findings 16 and 18).

let setup: Awaited<ReturnType<typeof setupSale>>;
beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await setJournalMode("LIVE");
  setup = await setupSale({ currency: "USD" });
});

const invoiceFor = async (amount: number) =>
  (await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: amount }], "USD")).invoice.id;
const read = async (id: string) => {
  const i = await prisma.invoice.findUniqueOrThrow({ where: { id } });
  return [i.status, i.paidAmount.toString(), i.paidAmountMain?.toString()];
};
const owed = async (direction: "RECEIVABLE" | "PAYABLE") =>
  (await prisma.creditBalance.findFirst({ where: { counterpartyId: setup.customerId, currency: "USD", direction } }))?.balance.toString();
const checksPass = async () => {
  const all = [...(await runChecks(prisma as never)), ...(await runChecks(prisma as never, JOURNAL_CHECKS as never))];
  expect(all.filter((r) => r.failures.length).map((r) => [r.key, r.failures])).toEqual([]);
};

describe("a customer who pays more than the invoice", () => {
  it("is refused until the extra is kept on purpose, then pays it off and holds the rest", async () => {
    const id = await invoiceFor(100);
    const pay = (keepRest?: boolean) =>
      registerPayment({ customerId: setup.customerId, accountId: setup.accountId, keepRest, allocations: [{ invoiceId: id, amount: "150" }] });
    await expect(pay()).rejects.toThrow("OVER_PAYMENT");
    const cash = await pay(true);
    expect(cash.amountDelta.toString()).toBe("150");
    expect(await read(id)).toEqual(["PAID", "100", "100"]);
    expect([await owed("RECEIVABLE"), await owed("PAYABLE")]).toEqual(["0", "50"]);
    await checksPass();
  });
});

describe("a settlement", () => {
  const setOff = (amount: string) =>
    createPartySettlement({
      fromPartyId: setup.customerId, fromCurrency: "USD", fromDirection: "RECEIVABLE", fromAmount: amount,
      toPartyId: setup.customerId, toCurrency: "USD", toDirection: "PAYABLE",
    });

  it("pays the oldest invoices with what it took off the debt", async () => {
    await prisma.thirdParty.update({ where: { id: setup.customerId }, data: { isVendor: true } });
    await postPartyOpeningBalance({ counterpartyId: setup.customerId, currency: "USD", direction: "PAYABLE", amount: "130" });
    const [first, second] = [await invoiceFor(100), await invoiceFor(100)];
    await setOff("130");
    expect(await read(first)).toEqual(["PAID", "100", "100"]);
    expect(await read(second)).toEqual(["PARTIALLY_PAID", "30", "30"]);
    expect([await owed("RECEIVABLE"), await owed("PAYABLE")]).toEqual(["70", "0"]);
    await checksPass();
  });

  it("clears a debt with no invoice behind it first", async () => {
    await postPartyOpeningBalance({ counterpartyId: setup.customerId, currency: "USD", direction: "RECEIVABLE", amount: "80" });
    await postPartyOpeningBalance({ counterpartyId: setup.customerId, currency: "USD", direction: "PAYABLE", amount: "100" });
    const id = await invoiceFor(100);
    await setOff("100");
    expect(await read(id)).toEqual(["PARTIALLY_PAID", "20", "20"]);
    await checksPass();
  });
});
