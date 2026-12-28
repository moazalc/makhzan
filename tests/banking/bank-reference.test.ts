import { perMain as toRate } from "../helpers/rates";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeProduct, makeThirdParty } from "../helpers/fixtures";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import {
  createAccount,
  createExpense,
  createExpenseCategory,
  getVoucherForPrint,
  listTransactions,
} from "@/modules/banking/service";
import {
  confirmOrder,
  createCreditNote,
  createInvoiceFromPO,
  createLandedCost,
  createPurchaseOrder,
  registerPayment,
  validateCreditNote,
  validateVendorInvoice,
} from "@/modules/invoices/service";

// ---------------------------------------------------------------------------
// The paperwork behind a payment: the bank's reference (or SWIFT), and which
// ledger rows the action reports back so the dialog can attach the bank slip.
//
// Every form that moves money records the reference on the cash row it writes,
// and hands back exactly the rows a file belongs on — both legs of a transfer,
// each cash leg of a landed-cost payment, nothing for a cost paid onto the
// vendor's آجل.
// ---------------------------------------------------------------------------

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const invoiceActions = await import("@/modules/invoices/actions");
const bankingActions = await import("@/modules/banking/actions");

const REF = "SWIFT-FT26294XK1";

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

const txn = (id: string) => prisma.accountTransaction.findUniqueOrThrow({ where: { id } });

const on = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** A validated purchase invoice with a USD freight cost and a LYD customs cost. */
async function purchaseWithLandedCost() {
  const [vendor, product, category] = await Promise.all([
    makeThirdParty(),
    makeProduct(),
    prisma.expenseCategory.create({ data: { name: "شحن" } }),
  ]);
  await prisma.currencyRate.create({
    data: { currency: "LYD", effectiveFrom: on("2020-01-01"), rateToMain: toRate("9") },
  });
  const order = await createPurchaseOrder({
    customerId: vendor.id,
    currency: "LYD",
    discountPct: "0",
    lines: [
      { productId: product.id, description: "Filter", quantity: "10", unitPrice: "10", discountPct: "0", taxRate: "0" },
    ],
  });
  await confirmOrder(order.id);
  const invoice = await createInvoiceFromPO(order.id);
  await validateVendorInvoice(invoice.id, `V-${order.ref}`);
  const doc = await createLandedCost({
    invoiceId: invoice.id,
    lines: [
      { label: "Freight", categoryId: category.id, amount: "200", currency: "USD" },
      { label: "Customs", categoryId: category.id, amount: "1500", currency: "LYD", perMain: "9" },
      { label: "Agent", categoryId: category.id, amount: "50", currency: "LYD", perMain: "9" },
    ],
  });
  const lines = await prisma.landedCostLine.findMany({ where: { landedCostId: doc.id } });
  const [usd, lyd] = await Promise.all([
    createAccount({ name: "USD", type: "CURRENT", currency: "USD", isDefault: false, openingBalance: "10000" }),
    createAccount({ name: "LYD", type: "CASH", currency: "LYD", isDefault: false, openingBalance: "100000" }),
  ]);
  const line = (label: string) => lines.find((l) => l.label === label)!.id;
  return { vendorId: vendor.id, invoiceId: invoice.id, docId: doc.id, line, usdId: usd.id, lydId: lyd.id };
}

describe("bank reference and attachable rows, per payment form", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("receive payment: stores the reference and reports the cash row", async () => {
    const s = await setupSale();
    const { invoice } = await makeValidatedInvoice(s);

    const state = await invoiceActions.registerPaymentAction(
      invoice.id,
      s.customerId,
      {},
      form({ accountId: s.accountId, amount: "100", externalRef: REF }),
    );

    expect(state.ok).toBe(true);
    expect(state.posted).toHaveLength(1);
    const row = await txn(state.posted![0].entityId);
    expect(state.posted![0].entityType).toBe("AccountTransaction");
    expect(row.type).toBe("INVOICE_PAYMENT_IN");
    expect(row.externalRef).toBe(REF);
  });

  it("an empty reference is stored as nothing, not as an empty string", async () => {
    const s = await setupSale();
    const { invoice } = await makeValidatedInvoice(s);
    const state = await invoiceActions.registerPaymentAction(
      invoice.id,
      s.customerId,
      {},
      form({ accountId: s.accountId, amount: "100", externalRef: "  " }),
    );
    expect((await txn(state.posted![0].entityId)).externalRef).toBeNull();
  });

  it("bulk payment: returns where to go instead of redirecting, so the slip can upload first", async () => {
    const s = await setupSale();
    const { invoice } = await makeValidatedInvoice(s);
    const payload = JSON.stringify({
      customerId: s.customerId,
      accountId: s.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "100" }],
    });

    const state = await invoiceActions.registerBulkPaymentAction("SALE", {}, form({ payload, externalRef: REF }));

    expect(state).toMatchObject({ ok: true, redirectTo: "/invoices" });
    expect((await txn(state.posted![0].entityId)).externalRef).toBe(REF);
  });

  it("refund: stores the reference on the refund's cash row", async () => {
    const s = await setupSale();
    const { invoice } = await makeValidatedInvoice(s);
    await registerPayment({
      customerId: s.customerId,
      accountId: s.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "100" }],
    });
    const [line] = await prisma.invoiceLine.findMany({ where: { invoiceId: invoice.id } });
    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line.id, quantity: "1" }],
    });
    await validateCreditNote(note.id, { returnToStock: false });

    const state = await invoiceActions.refundCreditNoteAction(
      note.id,
      {},
      form({ accountId: s.accountId, amount: "40", externalRef: REF }),
    );

    expect(state.ok).toBe(true);
    const row = await txn(state.posted![0].entityId);
    expect(row.type).toBe("REFUND_OUT");
    expect(row.externalRef).toBe(REF);
  });

  it("pay vendor: stores the reference on the money going out", async () => {
    const s = await purchaseWithLandedCost();
    const state = await invoiceActions.payVendorAction(
      s.invoiceId,
      s.vendorId,
      {},
      form({ accountId: s.lydId, amount: "100", externalRef: REF }),
    );

    expect(state.ok).toBe(true);
    const row = await txn(state.posted![0].entityId);
    expect(row.type).toBe("INVOICE_PAYMENT_OUT");
    expect(row.externalRef).toBe(REF);
  });

  it("landed cost: every cash leg carries the reference; a cost put on the vendor's آجل is not a bank row", async () => {
    const s = await purchaseWithLandedCost();
    const settlements = JSON.stringify([
      { landedCostLineId: s.line("Freight"), amount: "200", method: "CASH", accountId: s.usdId },
      { landedCostLineId: s.line("Customs"), amount: "1500", method: "CASH", accountId: s.lydId },
      { landedCostLineId: s.line("Agent"), amount: "50", method: "VENDOR" },
    ]);

    const state = await invoiceActions.payLandedCostAction(
      s.docId,
      s.invoiceId,
      {},
      form({ settlements, externalRef: REF }),
    );

    expect(state.ok).toBe(true);
    expect(state.posted).toHaveLength(2);
    const rows = await Promise.all(state.posted!.map((p) => txn(p.entityId)));
    expect(rows.map((r) => r.accountId).sort()).toEqual([s.usdId, s.lydId].sort());
    for (const row of rows) expect(row.externalRef).toBe(REF);
  });

  it("transfer: both legs carry the reference and both are reported", async () => {
    const [from, to] = await Promise.all([
      createAccount({ name: "A", type: "CASH", currency: "LYD", isDefault: false, openingBalance: "1000" }),
      createAccount({ name: "B", type: "CASH", currency: "LYD", isDefault: false }),
    ]);

    const state = await bankingActions.createTransferAction(
      {},
      form({ fromAccountId: from.id, toAccountId: to.id, fromAmount: "250", externalRef: REF }),
    );

    expect(state).toMatchObject({ ok: true, redirectTo: "/banking/transfers" });
    const legs = await Promise.all(state.posted!.map((p) => txn(p.entityId)));
    expect(legs.map((l) => l.type).sort()).toEqual(["TRANSFER_IN", "TRANSFER_OUT"]);
    for (const leg of legs) expect(leg.externalRef).toBe(REF);
  });

  it("expense payment: stores the reference and reports the cash row", async () => {
    const account = await createAccount({
      name: "A",
      type: "CASH",
      currency: "LYD",
      isDefault: false,
      openingBalance: "1000",
    });
    const category = await createExpenseCategory({ name: "كهرباء" });
    const expense = await createExpense({ categoryId: category.id, accountId: account.id, amount: "80" });

    const state = await bankingActions.payExpenseAction(
      expense.id,
      {},
      form({ amount: "80", accountId: account.id, externalRef: REF }),
    );

    expect(state.ok).toBe(true);
    const row = await txn(state.posted!.entityId);
    expect(row.type).toBe("EXPENSE");
    expect(row.externalRef).toBe(REF);
  });
});

describe("the paperclip and the voucher", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("a bank row's paperclip opens its newest file", async () => {
    const account = await createAccount({
      name: "A",
      type: "CASH",
      currency: "LYD",
      isDefault: false,
      openingBalance: "500",
    });
    const [row] = await prisma.accountTransaction.findMany({ where: { accountId: account.id } });
    const attach = (name: string, createdAt: Date) =>
      prisma.attachment.create({
        data: {
          entityType: "AccountTransaction",
          entityId: row.id,
          kind: "DOCUMENT",
          path: `attachment/test/${name}`,
          mime: "application/pdf",
          size: 1,
          originalName: name,
          createdAt,
        },
      });
    await attach("old.pdf", new Date("2026-01-01"));
    const newest = await attach("slip.pdf", new Date("2026-02-01"));

    const { rows } = await listTransactions({
      page: 1,
      pageSize: 20,
      q: "",
      sort: { field: "valueDate", dir: "asc" },
      accountId: account.id,
    });

    expect(rows[0].documentCount).toBe(2);
    expect(rows[0].latestDocumentId).toBe(newest.id);
  });

  it("a row with no file has nothing to open", async () => {
    const account = await createAccount({
      name: "A",
      type: "CASH",
      currency: "LYD",
      isDefault: false,
      openingBalance: "500",
    });
    const { rows } = await listTransactions({
      page: 1,
      pageSize: 20,
      q: "",
      sort: { field: "valueDate", dir: "asc" },
      accountId: account.id,
    });
    expect(rows[0].latestDocumentId).toBeNull();
  });

  it("the printed voucher carries the bank reference", async () => {
    const s = await setupSale();
    const { invoice } = await makeValidatedInvoice(s);
    const cash = await registerPayment({
      customerId: s.customerId,
      accountId: s.accountId,
      externalRef: REF,
      allocations: [{ invoiceId: invoice.id, amount: "100" }],
    });

    const printable = await getVoucherForPrint(cash.id);
    expect(printable?.voucher.externalRef).toBe(REF);
  });
});
