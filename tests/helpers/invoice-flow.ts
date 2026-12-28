import type { Currency } from "@/lib/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import {
  confirmOrder,
  createInvoiceFromOrder,
  createOrder,
  validateInvoice,
} from "@/modules/invoices/service";
import { createAccount } from "@/modules/banking/service";
import { makeProduct, makeThirdParty, makeWarehouse } from "./fixtures";

// ---------------------------------------------------------------------------
// Walks the real sales pipeline (Order → confirm → Invoice → validate) so tests
// about payment and validation start from a genuinely-posted document.
//
// Unlike ./fixtures.ts this goes THROUGH the service layer, deliberately: a
// hand-written Invoice row would skip the totals denormalization and the آجل
// posting, which are exactly the preconditions the payment tests depend on.
// Requires a viewer with the relevant permissions (use asSuperAdmin()).
// ---------------------------------------------------------------------------

export type SaleSetup = {
  customerId: string;
  productId: string;
  warehouseId: string;
  accountId: string;
};

/** Customer + product + warehouse + a cash account, in dinars unless told otherwise. */
export async function setupSale(options: { openingBalance?: number; currency?: Currency } = {}) {
  const currency = options.currency ?? "LYD";
  const [customer, product, warehouse] = await Promise.all([
    makeThirdParty(),
    makeProduct({ currency }),
    makeWarehouse(),
  ]);
  const account = await createAccount({
    name: "الصندوق",
    type: "CASH",
    currency,
    isDefault: false,
    // Money crosses the schema boundary as a STRING everywhere (the inputs are
    // form-derived). Tests speak numbers for readability; this is the adapter.
    openingBalance: options.openingBalance ? String(options.openingBalance) : undefined,
  });
  return {
    customerId: customer.id,
    productId: product.id,
    warehouseId: warehouse.id,
    accountId: account.id,
  } satisfies SaleSetup;
}

// Accepts either form: tests read better with numbers, but a string keeps a
// value like "0.001" exact and matches what a real form submits.
type Amount = string | number;

type LineSpec = {
  quantity: Amount;
  unitPrice: Amount;
  discountPct?: Amount;
  taxRate?: Amount;
};

/** Numbers in, form-shaped strings out (see the note in setupSale). */
const toLineInput = (productId: string) => (line: LineSpec, index: number) => ({
  productId,
  description: `Line ${index + 1}`,
  quantity: String(line.quantity),
  unitPrice: String(line.unitPrice),
  discountPct: String(line.discountPct ?? 0),
  taxRate: String(line.taxRate ?? 0),
});

/**
 * A VALIDATED sales invoice for the given lines. Returns the invoice row plus
 * the order it came from.
 */
export async function makeValidatedInvoice(
  setup: Pick<SaleSetup, "customerId" | "productId">,
  lines: LineSpec[] = [{ quantity: 1, unitPrice: 100 }],
  currency: Currency = "LYD",
  // Whole-document discount, as the builders submit it (a percentage string).
  discountPct = "0",
) {
  const order = await createOrder({
    customerId: setup.customerId,
    currency,
    discountPct,
    lines: lines.map(toLineInput(setup.productId)),
  });
  await confirmOrder(order.id);
  const draft = await createInvoiceFromOrder(order.id);
  const invoice = await validateInvoice(draft.id);
  return { order, invoice };
}

/** A DRAFT sales invoice (not yet validated) — for testing the gate itself. */
export async function makeDraftInvoice(
  setup: Pick<SaleSetup, "customerId" | "productId">,
  lines: LineSpec[] = [{ quantity: 1, unitPrice: 100 }],
  currency: Currency = "LYD",
) {
  const order = await createOrder({
    customerId: setup.customerId,
    currency,
    discountPct: "0",
    lines: lines.map(toLineInput(setup.productId)),
  });
  await confirmOrder(order.id);
  return { order, invoice: await createInvoiceFromOrder(order.id) };
}

export async function reload(invoiceId: string) {
  return prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
}
