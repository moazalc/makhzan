import { perMain } from "../helpers/rates";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { usdFlow } from "../helpers/reconcile-flow";
import { registerPayment } from "@/modules/invoices/service";
import { createAccount } from "@/modules/banking/service";
import { runChecks } from "@/lib/reconcile/run";
import { MAIN_CHECKS } from "@/lib/reconcile/checks";

// ---------------------------------------------------------------------------
// The main-currency checks: every frozen value follows its amount and its rate
// (main-measure), and nothing was left unmeasured while a rate was in force
// (main-rate-missing). Each drift case breaks one figure and expects exactly
// the check that owns it to name it.
// ---------------------------------------------------------------------------

async function results() {
  const all = await runChecks(prisma, MAIN_CHECKS);
  return Object.fromEntries(all.map((r) => [r.key, r]));
}

async function onlyMeasureFails() {
  const r = await results();
  expect(r["main-rate-missing"]!.ok).toBe(true);
  expect(r["main-measure"]!.ok).toBe(false);
  return r["main-measure"]!.failures;
}

/**
 * A $1,000 debt booked at 7 and paid by transfer at the bank rate 7.5, as it was
 * stored while the dollar had two rates. Clients hold such rows and the check
 * must keep understanding them; nothing writes them any more.
 */
async function transferPayment() {
  await prisma.currencyRate.create({ data: { currency: "LYD", effectiveFrom: new Date(), rateToMain: perMain(7) } });
  const setup = await setupSale({ currency: "USD" });
  const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000 }], "USD");
  const lyd = await createAccount({ name: "مصرف", type: "CURRENT", currency: "LYD", isDefault: false });
  await registerPayment({
    customerId: setup.customerId,
    accountId: lyd.id,
    rate: "7.5",
    allocations: [{ invoiceId: invoice.id, amount: "1000" }],
  });
  const alloc = await prisma.paymentAllocation.findFirstOrThrow({ where: { invoiceId: invoice.id } });
  await prisma.accountTransaction.update({
    where: { id: alloc.cashTxnId! },
    data: { rateToMain: perMain(7), amountDeltaMain: dec("1071.43") },
  });
  await prisma.invoice.update({ where: { id: invoice.id }, data: { paidAmountMain: dec("1071.43") } });
  await prisma.paymentAllocation.update({
    where: { id: alloc.id },
    data: {
      rateType: "BANK",
      rateToMain: perMain(7),
      amountMain: dec("1071.43"),
      bankRateDiffMain: dec("71.43"),
      fxGainLossMain: dec(0),
    },
  });
  return alloc.id;
}

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("USD checks", () => {
  it("a flow touching every USD column passes both checks", async () => {
    await usdFlow();
    const r = await results();
    expect(Object.keys(r).sort()).toEqual(["main-measure", "main-rate-missing"]);
    expect(r["main-measure"]!.failures).toEqual([]);
    expect(r["main-rate-missing"]!.failures).toEqual([]);
  });

  it("a drift past the cent of rounding fails main-measure only", async () => {
    await usdFlow();
    const row = await prisma.accountTransaction.findFirstOrThrow({ where: { type: "SALARY" } });
    await prisma.$executeRaw`UPDATE "AccountTransaction" SET "amountDeltaMain" = "amountDeltaMain" + 0.02 WHERE id = ${row.id}`;
    const failures = await onlyMeasureFails();
    expect(failures).toEqual([
      expect.objectContaining({ table: "AccountTransaction", id: row.id, column: "amountDeltaMain" }),
    ]);
  });

  it("an invoice total that is not its two parts fails", async () => {
    const flow = await usdFlow();
    await prisma.$executeRaw`UPDATE "Invoice" SET "totalMain" = "totalMain" + 0.01 WHERE id = ${flow.discountedId}`;
    expect(await onlyMeasureFails()).toEqual([
      expect.objectContaining({ table: "Invoice", id: flow.discountedId, column: "totalMain" }),
    ]);
  });

  it("an invoice paid figure that is not its allocations fails", async () => {
    await usdFlow();
    const alloc = await prisma.paymentAllocation.findFirstOrThrow();
    await prisma.$executeRaw`UPDATE "Invoice" SET "paidAmountMain" = "paidAmountMain" + 0.01 WHERE id = ${alloc.invoiceId}`;
    expect(await onlyMeasureFails()).toEqual([
      expect.objectContaining({ table: "Invoice", id: alloc.invoiceId, column: "paidAmountMain" }),
    ]);
  });

  it("an FX gain or loss that does not follow fails", async () => {
    await usdFlow();
    const alloc = await prisma.paymentAllocation.findFirstOrThrow();
    await prisma.$executeRaw`UPDATE "PaymentAllocation" SET "fxGainLossMain" = "fxGainLossMain" + 0.02 WHERE id = ${alloc.id}`;
    expect(await onlyMeasureFails()).toEqual([
      expect.objectContaining({ table: "PaymentAllocation", id: alloc.id, column: "fxGainLossMain" }),
    ]);
  });

  it("a transfer payment passes the USD checks", async () => {
    const allocId = await transferPayment();
    const alloc = await prisma.paymentAllocation.findUniqueOrThrow({ where: { id: allocId } });
    expect(alloc.bankRateDiffMain?.toFixed(2)).toBe("71.43");
    const r = await results();
    expect(r["main-measure"]!.failures).toEqual([]);
    expect(r["main-rate-missing"]!.failures).toEqual([]);
  });

  it("a bank rate difference that does not follow fails", async () => {
    const allocId = await transferPayment();
    await prisma.$executeRaw`UPDATE "PaymentAllocation" SET "bankRateDiffMain" = "bankRateDiffMain" + 0.02 WHERE id = ${allocId}`;
    // Both the FX figure (which subtracts the gap) and the gap's own replay
    // (Decision 8) no longer follow.
    const failures = await onlyMeasureFails();
    expect(failures.map((f) => [f.table, f.id, f.column]).sort()).toEqual([
      ["PaymentAllocation", allocId, "bankRateDiffMain"],
      ["PaymentAllocation", allocId, "fxGainLossMain"],
    ]);
  });

  it("a bank rate difference on a cash payment fails", async () => {
    const allocId = await transferPayment();
    await prisma.$executeRaw`UPDATE "PaymentAllocation" SET "rateType" = 'CASH' WHERE id = ${allocId}`;
    expect(await onlyMeasureFails()).toEqual([
      expect.objectContaining({ table: "PaymentAllocation", id: allocId, column: "bankRateDiffMain" }),
    ]);
  });

  it("a USD row measured at a rate other than its own fails", async () => {
    const flow = await usdFlow();
    // Moved consistently, so only the rate itself is wrong.
    await prisma.$executeRaw`
      UPDATE "Expense" SET "rateToMain" = 2, "amountMain" = "amount" * 2
      WHERE id = ${flow.expenseId}`;
    expect(await onlyMeasureFails()).toEqual([
      expect.objectContaining({ table: "Expense", id: flow.expenseId, column: "rateToMain" }),
    ]);
  });

  it("an allocation measured at a rate other than its cash row's fails", async () => {
    await usdFlow();
    const alloc = await prisma.paymentAllocation.findFirstOrThrow();
    await prisma.$executeRaw`UPDATE "PaymentAllocation" SET "rateToMain" = "rateToMain" + 1 WHERE id = ${alloc.id}`;
    expect(await onlyMeasureFails()).toContainEqual(
      expect.objectContaining({ table: "PaymentAllocation", id: alloc.id, column: "rateToMain" }),
    );
  });

  it("a missing USD rate fails main-rate-missing", async () => {
    await usdFlow();
    const entry = await prisma.creditEntry.findFirstOrThrow({ where: { type: "ACCRUED", sourceType: "INVOICE" } });
    await prisma.$executeRaw`UPDATE "CreditEntry" SET "rateToMain" = NULL, "amountDeltaMain" = NULL WHERE id = ${entry.id}`;
    const r = await results();
    expect(r["main-measure"]!.failures).toEqual([]);
    expect(r["main-rate-missing"]!.failures).toEqual([
      expect.objectContaining({ table: "CreditEntry", id: entry.id }),
    ]);
  });

  it("a row from before its currency had a rate passes", async () => {
    const acc = await createAccount({ name: "دينار", type: "CASH", currency: "LYD", isDefault: false, openingBalance: "500" });
    await prisma.currencyRate.deleteMany();
    await prisma.accountTransaction.updateMany({ where: { accountId: acc.id }, data: { rateToMain: null, amountDeltaMain: null } });
    const r = await results();
    expect(r["main-measure"]!.failures).toEqual([]);
    expect(r["main-rate-missing"]!.failures).toEqual([]);
  });
});
