import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import {
  confirmOrder,
  createInvoiceFromPO,
  createPurchaseOrder,
  deliverInvoice,
  payVendor,
  receivePurchaseOrder,
  registerPayment,
  validateVendorInvoice,
} from "@/modules/invoices/service";
import { runChecks } from "@/lib/reconcile/run";

// ---------------------------------------------------------------------------
// The reconciliation harness answers one question about a database: do the
// denormalized balances still equal the immutable rows they summarize? Each
// test drifts exactly one balance and expects exactly that check to fail, so a
// check that is too loose (passes drift) or too eager (fails clean data) shows.
// ---------------------------------------------------------------------------

/** One purchase (PO → vendor invoice → receive → pay) and one sale (→ deliver → pay). */
async function fullFlow() {
  const setup = await setupSale({ openingBalance: 10000 });

  const po = await createPurchaseOrder({
    customerId: setup.customerId,
    currency: "LYD",
    discountPct: "0",
    lines: [
      { productId: setup.productId, description: "Part", quantity: "10", unitPrice: "50", discountPct: "0", taxRate: "0" },
    ],
  });
  await confirmOrder(po.id);
  const bill = await createInvoiceFromPO(po.id);
  await validateVendorInvoice(bill.id, "V-1");
  await receivePurchaseOrder({
    orderId: po.id,
    lines: [{ productId: setup.productId, warehouseId: setup.warehouseId, quantity: "10" }],
  });
  await payVendor({
    customerId: setup.customerId,
    accountId: setup.accountId,
    allocations: [{ invoiceId: bill.id, amount: "500" }],
  });

  const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 4, unitPrice: 80 }]);
  await deliverInvoice({
    invoiceId: invoice.id,
    lines: [{ productId: setup.productId, warehouseId: setup.warehouseId, quantity: "4" }],
  });
  await registerPayment({
    customerId: setup.customerId,
    accountId: setup.accountId,
    allocations: [{ invoiceId: invoice.id, amount: "320" }],
  });
  return setup;
}

async function failing() {
  const results = await runChecks(prisma);
  return Object.fromEntries(results.map((r) => [r.key, r]));
}

describe("reconciliation checks", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("empty database passes every check", async () => {
    const results = await runChecks(prisma);
    expect(results.map((r) => r.key).sort()).toEqual(["bank-balance", "credit-balance", "stock-level"]);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  it("a full sale and purchase flow passes", async () => {
    await fullFlow();
    const results = await runChecks(prisma);
    expect(results.filter((r) => !r.ok)).toEqual([]);
  });

  it("bank balance off by one cent fails", async () => {
    const setup = await fullFlow();
    await prisma.$executeRaw`UPDATE "BankAccount" SET balance = balance + 0.01 WHERE id = ${setup.accountId}`;
    const r = await failing();
    expect(r["bank-balance"]!.ok).toBe(false);
    expect(r["bank-balance"]!.failures).toHaveLength(1);
    expect(r["bank-balance"]!.failures[0]!.accountId).toBe(setup.accountId);
    expect(r["credit-balance"]!.ok).toBe(true);
    expect(r["stock-level"]!.ok).toBe(true);
  });

  it("credit balance drift fails", async () => {
    await fullFlow();
    const row = await prisma.creditBalance.findFirstOrThrow();
    await prisma.$executeRaw`UPDATE "CreditBalance" SET balance = balance + 1 WHERE id = ${row.id}`;
    const r = await failing();
    expect(r["credit-balance"]!.ok).toBe(false);
    expect(r["credit-balance"]!.failures).toHaveLength(1);
    expect(r["credit-balance"]!.failures[0]!.creditBalanceId).toBe(row.id);
    expect(r["bank-balance"]!.ok).toBe(true);
    expect(r["stock-level"]!.ok).toBe(true);
  });

  it("stock level drift fails", async () => {
    await fullFlow();
    const row = await prisma.stockLevel.findFirstOrThrow();
    await prisma.$executeRaw`UPDATE "StockLevel" SET quantity = quantity + 1 WHERE id = ${row.id}`;
    const r = await failing();
    expect(r["stock-level"]!.ok).toBe(false);
    expect(r["stock-level"]!.failures).toHaveLength(1);
    expect(r["bank-balance"]!.ok).toBe(true);
    expect(r["credit-balance"]!.ok).toBe(true);
  });

  it("movements without a stock level fail", async () => {
    const setup = await fullFlow();
    await prisma.stockLevel.deleteMany({ where: { productId: setup.productId, warehouseId: setup.warehouseId } });
    const r = await failing();
    expect(r["stock-level"]!.ok).toBe(false);
    expect(r["stock-level"]!.failures).toEqual([
      expect.objectContaining({ productId: setup.productId, warehouseId: setup.warehouseId }),
    ]);
  });
});
