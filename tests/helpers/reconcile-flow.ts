import type { Currency } from "@/lib/generated/prisma/enums";
import { getMainCurrency } from "@/lib/fx";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/lib/generated/prisma/client";
import {
  confirmOrder,
  createCreditNote,
  createInvoiceFromPO,
  createLandedCost,
  createPurchaseOrder,
  deliverInvoice,
  getInvoiceCreditables,
  giveDiscount,
  payLandedCost,
  payVendor,
  receivePurchaseOrder,
  refundCreditNote,
  registerPayment,
  validateCreditNote,
  validateVendorInvoice,
} from "@/modules/invoices/service";
import {
  createAccount,
  createEmployee,
  createExpense,
  createExpenseCategory,
  createPayslip,
  payExpense,
  paySalary,
  postCreditEntry,
} from "@/modules/banking/service";
import { createPartySettlement } from "@/modules/banking/settlements";
import { postPartyOpeningBalance } from "@/modules/banking/manual";
import { makeThirdParty } from "./fixtures";
import { makeValidatedInvoice, setupSale } from "./invoice-flow";

// ---------------------------------------------------------------------------
// Flows for the reconciliation tests. They go through the service layer, like
// ./invoice-flow.ts, because the checks are about what the real writes leave
// behind. Require a viewer with every permission (asSuperAdmin()).
// ---------------------------------------------------------------------------

const dec = (value: string) => new Prisma.Decimal(value);

/** One purchase (PO → vendor invoice → receive → pay) and one sale (→ deliver → pay). */
export async function fullFlow(currency: Currency = "LYD") {
  const setup = await setupSale({ openingBalance: 10000, currency });

  const po = await createPurchaseOrder({
    customerId: setup.customerId,
    currency,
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

  const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 4, unitPrice: 80 }], currency);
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

/**
 * `fullFlow` plus one of everything else that freezes a USD value: a late
 * discount, a credit note refund, a landed cost and its payment, an expense
 * paid across currencies, a payslip and its payment, and a cross-currency
 * party settlement. `only` runs it all in one currency.
 */
export async function usdFlow(options: { partyOpenings?: boolean; typedRates?: boolean; only?: Currency } = {}) {
  // Rates agreed on the payment itself, which no rate list can reproduce later.
  const typed = options.typedRates ?? true;
  const main = options.only ?? "USD";
  const books = await getMainCurrency();
  const cur = options.only ?? "LYD";
  const third = options.only ?? "AED";
  const setup = await fullFlow(cur);

  const { invoice: returned } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 1000 }], cur);
  await registerPayment({
    customerId: setup.customerId,
    accountId: setup.accountId,
    allocations: [{ invoiceId: returned.id, amount: "1000" }],
  });
  const [line] = await getInvoiceCreditables(returned.id);
  const note = await createCreditNote({
    invoiceId: returned.id,
    returnToStock: false,
    lines: [{ invoiceLineId: line!.lineId, quantity: "1" }],
  });
  await validateCreditNote(note.id, { returnToStock: false });
  await refundCreditNote({ creditNoteId: note.id, accountId: setup.accountId, amount: "400" });

  const { invoice: discounted } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 500 }], cur);
  await giveDiscount({ invoiceId: discounted.id, amount: "50" });

  // A second purchase, not received, so its landed costs stay writable.
  const po = await createPurchaseOrder({
    customerId: setup.customerId,
    currency: cur,
    discountPct: "0",
    lines: [
      { productId: setup.productId, description: "Part", quantity: "5", unitPrice: "50", discountPct: "0", taxRate: "0" },
    ],
  });
  await confirmOrder(po.id);
  const bill = await createInvoiceFromPO(po.id);
  await validateVendorInvoice(bill.id, "V-2");
  const category = await createExpenseCategory({ name: "شحن" });
  const landed = await createLandedCost({
    invoiceId: bill.id,
    lines: [
      { label: "Customs", categoryId: category.id, amount: "1500", currency: cur, ...(cur !== books && { perMain: "5" }) },
      { label: "Freight", categoryId: category.id, amount: "200", currency: main, ...(main !== books && { perMain: "1.1" }) },
    ],
  });
  const landedLines = await prisma.landedCostLine.findMany({ where: { landedCostId: landed.id } });
  await payLandedCost({
    landedCostId: landed.id,
    settlements: landedLines.map((l) => ({
      landedCostLineId: l.id,
      amount: l.amount.toString(),
      method: "CASH" as const,
      accountId: setup.accountId,
      // The dollar freight, paid in dinars, at a rate of its own.
      ...(l.currency !== cur && { rate: typed ? "10.5" : "5" }),
    })),
  });

  const usdAccount = await createAccount({ name: "Second", type: "CURRENT", currency: main, isDefault: false });
  const expense = await createExpense({ categoryId: category.id, accountId: usdAccount.id, amount: "100" });
  await payExpense(expense.id, { amount: "100", accountId: setup.accountId, ...(!options.only && { rate: typed ? "11" : "5" }) });

  const employee = await createEmployee({ name: "موظف", baseSalary: "2000", currency: cur, status: "ACTIVE" });
  const payslip = await createPayslip({ employeeId: employee.id, period: "2026-11" });
  await paySalary(payslip.id, { amount: "1500", accountId: setup.accountId });

  const a = await makeThirdParty({ name: "A", code: "A" });
  const b = await makeThirdParty({ name: "B", code: "B" });
  // `partyOpenings`: state the two balances the way a user would (a journal
  // source of their own), instead of raw rows no business action writes.
  if (options.partyOpenings) {
    await postPartyOpeningBalance({ counterpartyId: a.id, currency: main, direction: "RECEIVABLE", amount: "1000" });
    await postPartyOpeningBalance({ counterpartyId: b.id, currency: third, direction: "PAYABLE", amount: "5000" });
  } else await prisma.$transaction(async (tx) => {
    await postCreditEntry(tx, {
      counterpartyId: a.id,
      currency: main,
      direction: "RECEIVABLE",
      type: "ACCRUED",
      amountDelta: dec("1000"),
    });
    await postCreditEntry(tx, {
      counterpartyId: b.id,
      currency: third,
      direction: "PAYABLE",
      type: "ACCRUED",
      amountDelta: dec("5000"),
    });
  });
  await createPartySettlement({
    fromPartyId: a.id,
    fromCurrency: main,
    fromDirection: "RECEIVABLE",
    fromAmount: "1000",
    toPartyId: b.id,
    toCurrency: third,
    toDirection: "PAYABLE",
    ...(!options.only && { rate: "3.6" }),
  });

  return { ...setup, discountedId: discounted.id, expenseId: expense.id };
}
