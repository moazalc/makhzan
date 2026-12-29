"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { saleCurrencyAllowed } from "./service/orders";
import { FxError, getMainCurrency } from "@/lib/fx";
import { ForbiddenError, enforce } from "@/lib/rbac/enforce";
import { isPeriodClosed } from "@/lib/ledger/shadow";
import { StockError } from "@/modules/warehouses/service";
import { BankError } from "@/modules/banking/service";
import {
  orderInputSchema,
  counterSaleSchema,
  deliveryInputSchema,
  paymentInputSchema,
  discountInputSchema,
  vendorInvoiceValidateSchema,
  receiptInputSchema,
  returnInputSchema,
  refundInputSchema,
  landedCostInputSchema,
  landedCostPaymentSchema,
} from "./schema";
import {
  createOrder,
  updateOrder,
  updatePurchaseOrder,
  updateInvoice,
  updateVendorInvoice,
  confirmOrder,
  cancelOrder,
  createInvoiceFromOrder,
  validateInvoice,
  setInvoiceDueDate,
  sellAtCounter,
  deliverInvoice,
  registerPayment,
  giveDiscount,
  undoDiscount,
  searchSellableProducts,
  getLastOrderForCustomer,
  getPartyPriceHistory,
  createPurchaseOrder,
  receivePurchaseOrder,
  createInvoiceFromPO,
  validateVendorInvoice,
  payVendor,
  searchPurchasableProducts,
  listOpenInvoices,
  createReturn,
  discardCreditNote,
  validateCreditNote,
  refundCreditNote,
  createLandedCost,
  updateLandedCost,
  deleteLandedCost,
  payLandedCost,
  InvoiceError,
  type SellableProductPage,
  type LastOrderSummary,
  type PriceHistoryEntry,
  type OpenInvoiceRow,
} from "./service";

import type { PostedRow } from "@/modules/banking/components/payment-paperwork";

export type FormState = { errors?: Record<string, string[]> };
// Dialogs use `ok` so the client can close + toast on success.
export type DialogFormState = {
  ok?: boolean;
  errors?: Record<string, string[]>;
  /**
   * The bank rows a payment just wrote, so the dialog can attach the picked
   * slip to them — see `payment-paperwork.tsx`. Empty when no cash moved.
   */
  posted?: PostedRow[];
};

const cashRows = (ids: (string | null | undefined)[]): PostedRow[] =>
  ids.filter((id): id is string => !!id).map((entityId) => ({ entityType: "AccountTransaction", entityId }));

/**
 * An InvoiceError's code, plus its `detail` when it carries one. The pair rides
 * in the existing string array so DialogFormState keeps its shape; the dialog
 * substitutes the second entry into the message's `{date}` token.
 */
function invoiceErrorState(error: InvoiceError): DialogFormState {
  return { errors: { _form: error.detail ? [error.code, error.detail] : [error.code] } };
}

/** For a one-click button: a refusal goes back to the page, which says why. */
async function orSayWhy<T>(page: string, work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof ForbiddenError) redirect(`${page}?error=FORBIDDEN`);
    if (isPeriodClosed(error)) redirect(`${page}?error=PERIOD_CLOSED`);
    if (error instanceof InvoiceError || error instanceof FxError) redirect(`${page}?error=${error.code}`);
    throw error;
  }
}

function fieldErrors(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path[0]?.toString() ?? "_form";
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

const FORBIDDEN_STATE: FormState = { errors: { _form: ["FORBIDDEN"] } };

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
  );
}

// --- Order ------------------------------------------------------------------

// The client serializes the whole order (customer + dynamic lines) into a single
// JSON `payload` field, so the many-line shape survives FormData.
export async function createOrderAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? "{}"));
  } catch {
    return { errors: { _form: ["INVALID_PAYLOAD"] } };
  }

  const parsed = orderInputSchema.safeParse(raw);
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  // Named customers buy in dollars (Phase 1c, Decision 9) — here, not in the
  // service, which stays general for the LYD documents already written.
  if (!saleCurrencyAllowed(parsed.data.currency, null, await getMainCurrency())) {
    return { errors: { _form: ["SALE_MUST_BE_USD"] } };
  }

  let created: Awaited<ReturnType<typeof createOrder>>;
  try {
    created = await createOrder(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/invoices/orders");
  // Land on the document just created, not the list — the next thing anyone
  // does with a new order is look at it (confirm it, add a receipt, print it).
  redirect(`/invoices/orders/${created.id}`);
}

// The four draft-edit screens (order/invoice × sale/purchase) all post the same
// payload plus the document's id, and differ only in which service call and which
// detail page they land on. The id rides in the form rather than through `.bind()`
// so the action keeps the plain (prevState, formData) shape.
async function runDraftUpdate(
  formData: FormData,
  save: (id: string, input: z.infer<typeof orderInputSchema>) => Promise<unknown>,
  detailPath: (id: string) => string,
): Promise<FormState> {
  const id = String(formData.get("documentId") ?? "");
  if (!id) return { errors: { _form: ["REQUIRED"] } };

  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? "{}"));
  } catch {
    return { errors: { _form: ["INVALID_PAYLOAD"] } };
  }

  const parsed = orderInputSchema.safeParse(raw);
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await save(id, parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  const path = detailPath(id);
  revalidatePath(path);
  revalidatePath(path.slice(0, path.lastIndexOf("/")));
  redirect(path);
}

export async function updateOrderAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  return runDraftUpdate(
    formData,
    async (id, input) => {
      // Permission first, so nobody without it learns anything about the
      // draft. Then: a draft may keep the currency it has; it may not move to
      // another non-USD one. A missing draft is the service's ORDER_NOT_FOUND.
      await enforce("invoices:update");
      const stored = await prisma.order.findUnique({ where: { id }, select: { currency: true } });
      if (stored && !saleCurrencyAllowed(input.currency, stored.currency, await getMainCurrency())) {
        throw new InvoiceError("SALE_MUST_BE_USD");
      }
      return updateOrder(id, input);
    },
    (id) => `/invoices/orders/${id}`,
  );
}

/**
 * Suppliers are owed the main currency. Here and not in the service, which stays
 * general for the purchases in other currencies already written.
 */
async function inMain(input: z.infer<typeof orderInputSchema>) {
  if (input.currency !== (await getMainCurrency())) throw new InvoiceError("PURCHASE_NOT_MAIN");
  return input;
}

export async function updatePurchaseOrderAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  return runDraftUpdate(
    formData,
    async (id, input) => updatePurchaseOrder(id, await inMain(input)),
    (id) => `/invoices/purchases/orders/${id}`,
  );
}

export async function updateInvoiceAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  return runDraftUpdate(
    formData,
    async (id, input) => {
      // The same rule as a sale order draft (Phase 1c, Decision 9): this screen
      // edits SALE invoice drafts only, which may keep their own currency or
      // move to USD. Permission first; a missing draft is INVOICE_NOT_FOUND.
      await enforce("invoices:update");
      const stored = await prisma.invoice.findUnique({ where: { id }, select: { currency: true } });
      if (stored && !saleCurrencyAllowed(input.currency, stored.currency, await getMainCurrency())) {
        throw new InvoiceError("SALE_MUST_BE_USD");
      }
      return updateInvoice(id, input);
    },
    (id) => `/invoices/${id}`,
  );
}

export async function updateVendorInvoiceAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  return runDraftUpdate(
    formData,
    async (id, input) => updateVendorInvoice(id, await inMain(input)),
    (id) => `/invoices/purchases/${id}`,
  );
}

// Status transitions from the order detail (soft reservation on/off). Void
// actions — permission/state errors bubble to the error boundary (the buttons
// are only rendered when valid).
export async function confirmOrderAction(id: string): Promise<void> {
  await orSayWhy(`/invoices/orders/${id}`, confirmOrder(id));
  revalidatePath("/invoices/orders");
  revalidatePath(`/invoices/orders/${id}`);
}

export async function cancelOrderAction(id: string): Promise<void> {
  await orSayWhy(`/invoices/orders/${id}`, cancelOrder(id));
  revalidatePath("/invoices/orders");
  revalidatePath(`/invoices/orders/${id}`);
}

// Read actions for the order builder's live picker. The catalog is thousands of
// SKUs, so the client searches/paginates the server instead of holding it all.
export async function searchProductsAction(params: {
  q?: string;
  page: number;
}): Promise<SellableProductPage> {
  return searchSellableProducts(params);
}

// What this party was last charged for the products currently on screen, for
// the price cells' tooltip. One round trip per (party, picker page) — never one
// per row — and nothing at all until a party is picked, since the history is
// meaningless without one.
export async function getPriceHistoryAction(params: {
  partyId: string;
  productIds: string[];
  direction: "SALE" | "PURCHASE";
}): Promise<Record<string, PriceHistoryEntry[]>> {
  if (!params.partyId || params.productIds.length === 0) return {};
  return getPartyPriceHistory(params);
}

// The customer's most recent order, fetched when a customer is picked (there is
// no customer at initial page load). Null when they've never ordered.
export async function getLastOrderAction(
  customerId: string,
): Promise<LastOrderSummary | null> {
  if (!customerId) return null;
  return getLastOrderForCustomer(customerId);
}

// --- Order → Invoice --------------------------------------------------------

export async function createInvoiceFromOrderAction(orderId: string): Promise<void> {
  const invoice = await orSayWhy(`/invoices/orders/${orderId}`, createInvoiceFromOrder(orderId));
  revalidatePath(`/invoices/orders/${orderId}`);
  revalidatePath("/invoices");
  redirect(`/invoices/${invoice.id}`);
}

// --- Invoice validation -----------------------------------------------------

/** The invoice page's due-date dialog. An empty date clears it. */
export async function setDueDateAction(
  id: string,
  _prev: { error?: string; ok?: boolean },
  formData: FormData,
): Promise<{ error?: string; ok?: boolean }> {
  const raw = String(formData.get("dueDate") ?? "").trim();
  const date = raw ? new Date(`${raw}T12:00:00.000Z`) : null;
  if (date && Number.isNaN(date.getTime())) return { error: "INVALID_DATE" };
  try {
    await setInvoiceDueDate(id, date);
  } catch (error) {
    if (error instanceof ForbiddenError) return { error: "FORBIDDEN" };
    if (isPeriodClosed(error)) return { error: "PERIOD_CLOSED" };
    if (error instanceof InvoiceError) return { error: error.code };
    throw error;
  }
  revalidatePath(`/invoices/${id}`);
  revalidatePath(`/invoices/purchases/${id}`);
  revalidatePath("/invoices");
  revalidatePath("/invoices/purchases");
  return { ok: true };
}

// Validating posts the amount owed at the invoice's own date, so a draft dated
// in a closed month is refused. The reason goes to the invoice page as
// `?error=`, as the banking undo pages do; anything unknown still throws.
export async function validateInvoiceAction(id: string): Promise<void> {
  try {
    await validateInvoice(id);
  } catch (error) {
    if (isPeriodClosed(error)) redirect(`/invoices/${id}?error=PERIOD_CLOSED`);
    if (error instanceof InvoiceError) redirect(`/invoices/${id}?error=${error.code}`);
    if (error instanceof ForbiddenError) redirect(`/invoices/${id}?error=FORBIDDEN`);
    throw error;
  }
  revalidatePath(`/invoices/${id}`);
  revalidatePath("/invoices");
}

// --- Delivery ---------------------------------------------------------------

export async function deliverInvoiceAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? "{}"));
  } catch {
    return { errors: { _form: ["INVALID_PAYLOAD"] } };
  }

  const parsed = deliveryInputSchema.safeParse(raw);
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await deliverInvoice(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    if (error instanceof StockError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/invoices/${parsed.data.invoiceId}`);
  revalidatePath("/products/warehouses");
  redirect(`/invoices/${parsed.data.invoiceId}`);
}

// --- Counter sale (بيع نقدي) -------------------------------------------------

// One submission does the whole sale. There is no draft to come back to and no
// second screen: the customer is standing there, and any step that can be left
// half-done is a step that leaves the shop's own books wrong.
export async function sellAtCounterAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? "{}"));
  } catch {
    return { errors: { _form: ["INVALID_PAYLOAD"] } };
  }

  const parsed = counterSaleSchema.safeParse(raw);
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  let sold: Awaited<ReturnType<typeof sellAtCounter>>;
  try {
    sold = await sellAtCounter(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    // The shelf was empty. Shown as a form error rather than thrown, because
    // it is a thing the counter can fix (pick another warehouse, sell what is
    // there) — not a crash.
    if (error instanceof StockError) return { errors: { _form: [error.code] } };
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath("/invoices");
  revalidatePath("/banking");
  revalidatePath("/products/warehouses");
  // Straight to the receipt: the next thing that happens is that it is handed
  // over, so the print view is the destination, not the invoice detail page.
  redirect(`/invoices/${sold.id}/print`);
}

// --- Payment ----------------------------------------------------------------

// Single-invoice payment from the invoice detail dialog. `customerId` and
// `invoiceId` are bound; the dialog supplies the account, amount and date.
export async function registerPaymentAction(
  invoiceId: string,
  customerId: string,
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = paymentInputSchema.safeParse({
    customerId,
    accountId: formData.get("accountId") ?? "",
    // Empty unless the paying account is in another currency — RateField only
    // renders (and only submits) on a cross-currency pair.
    rate: formData.get("rate") ?? "",
    date: formData.get("date") ?? "",
    note: formData.get("note") ?? "",
    externalRef: formData.get("externalRef") ?? "",
    keepRest: formData.get("keepRest") === "on",
    allocations: [
      {
        invoiceId,
        amount: formData.get("amount") ?? "",
        discountRest: formData.get("discountRest") === "on",
      },
    ],
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let cashTxnId: string;
  try {
    cashTxnId = (await registerPayment(parsed.data)).id;
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/invoices/${invoiceId}`);
  revalidatePath("/invoices");
  revalidatePath("/banking");
  return { ok: true, posted: cashRows([cashTxnId]) };
}

// --- Late discounts (#21) ---------------------------------------------------

// The invoice page's "Give discount" dialog. The dialog sends the amount it
// worked out (from an amount or a percentage of the total) and, when entered as
// a percentage, that percentage for the record.
export async function giveDiscountAction(
  invoiceId: string,
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = discountInputSchema.safeParse({
    invoiceId,
    amount: formData.get("amount") ?? "",
    pct: formData.get("pct") ?? "",
    date: formData.get("date") ?? "",
    note: formData.get("note") ?? "",
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  try {
    await giveDiscount(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return invoiceErrorState(error);
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }
  revalidatePath(`/invoices/${invoiceId}`);
  revalidatePath("/invoices");
  return { ok: true };
}

export async function undoDiscountAction(
  discountId: string,
  invoiceId: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    await undoDiscount(discountId);
  } catch (error) {
    if (error instanceof ForbiddenError) return { ok: false, error: "FORBIDDEN" };
    if (isPeriodClosed(error)) return { ok: false, error: "PERIOD_CLOSED" };
    if (error instanceof InvoiceError) return { ok: false, error: error.code };
    throw error;
  }
  revalidatePath(`/invoices/${invoiceId}`);
  revalidatePath("/invoices");
  return { ok: true };
}

// --- Credit notes (إشعار دائن) ----------------------------------------------

// Posts the return — ledger, stock and any cash — in one go. Not a redirect:
// the screen still has the bank slip to upload against the cash row it wrote,
// so it is told where to go and goes there itself once that is done.
export async function createReturnAction(
  direction: "SALE" | "PURCHASE",
  _prev: DialogFormState & { redirectTo?: string },
  formData: FormData,
): Promise<DialogFormState & { redirectTo?: string }> {
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? "{}"));
  } catch {
    return { errors: { _form: ["INVALID_PAYLOAD"] } };
  }
  // The bank reference rides as its own field, like every other money form —
  // see PaymentPaperworkFields.
  const parsed = returnInputSchema.safeParse({
    ...(raw as object),
    externalRef: formData.get("externalRef") ?? "",
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let result: Awaited<ReturnType<typeof createReturn>>;
  try {
    result = await createReturn(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return invoiceErrorState(error);
    if (error instanceof StockError) return { errors: { _form: [error.code] } };
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  const root = direction === "PURCHASE" ? "/invoices/purchases" : "/invoices";
  revalidatePath(root);
  revalidatePath("/banking");
  revalidatePath("/products/warehouses");
  return {
    ok: true,
    posted: result.cashTxnId ? cashRows([result.cashTxnId]) : [],
    redirectTo: `${root}/${parsed.data.invoiceId}`,
  };
}

// The hinge: reverses the balance and, when the goods came back, the stock.
// StockError (INSUFFICIENT_STOCK on a vendor return) and BankError
// (OVER_SETTLEMENT when nothing is left owing) both surface as form errors.
export async function validateCreditNoteAction(
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const id = String(formData.get("creditNoteId") ?? "");
  if (!id) return { errors: { _form: ["REQUIRED"] } };
  // The restock decision is re-confirmed in the dialog, so it comes over the
  // wire on every validation rather than being read back off the draft.
  const returnToStock = formData.get("returnToStock") === "on";
  // Per-line warehouses as answered in the dialog — sent on every validation,
  // whether the draft already named them or the user changed them here. A
  // malformed blob degrades to "the lines answer for themselves".
  let lineWarehouses: Record<string, string> = {};
  try {
    const raw = String(formData.get("lineWarehouses") ?? "");
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === "string" && v) lineWarehouses[k] = v;
        }
      }
    }
  } catch {
    lineWarehouses = {};
  }
  // Empty = leave it on the الآجل ledger as a running credit. Set = the money
  // changed hands there and then, into/out of this account.
  const refundAccountId = String(formData.get("refundAccountId") ?? "").trim() || null;
  try {
    await validateCreditNote(id, { returnToStock, lineWarehouses, refundAccountId });
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    // Validating can refund in the same breath, so this path raises the dated
    // refund error too — and it has no date field of its own to blame, which is
    // exactly why the message has to carry the day it wanted.
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return invoiceErrorState(error);
    if (error instanceof StockError) return { errors: { _form: [error.code] } };
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath("/invoices");
  revalidatePath("/invoices/purchases");
  revalidatePath("/banking");
  return { ok: true };
}

/**
 * Throw away a DRAFT credit note and go back to the invoice it was crediting.
 *
 * A redirect rather than a dialog state: the page this runs from is the note's
 * own, and that page no longer exists afterwards.
 */
export async function discardCreditNoteAction(id: string) {
  let target = "/invoices";
  try {
    const { direction, invoiceId } = await discardCreditNote(id);
    const base = direction === "SALE" ? "/invoices" : "/invoices/purchases";
    target = invoiceId ? `${base}/${invoiceId}` : base;
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return invoiceErrorState(error);
    throw error;
  }
  revalidatePath("/invoices");
  revalidatePath("/invoices/purchases");
  revalidatePath(target);
  redirect(target);
}

// Refund cash to a customer against a validated credit note. A dialog, so it
// reports `ok`; cash moves, so banking is revalidated. OVER_REFUND (more than the
// customer credit) and INSUFFICIENT_FUNDS (account floor) surface as form errors.
export async function refundCreditNoteAction(
  creditNoteId: string,
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = refundInputSchema.safeParse({
    creditNoteId,
    accountId: formData.get("accountId") ?? "",
    amount: formData.get("amount") ?? "",
    rate: formData.get("rate") ?? "",
    date: formData.get("date") ?? "",
    note: formData.get("note") ?? "",
    externalRef: formData.get("externalRef") ?? "",
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let cashTxnId: string;
  try {
    cashTxnId = (await refundCreditNote(parsed.data)).cashTxnId;
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return invoiceErrorState(error);
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/invoices/${creditNoteId}`);
  // A purchase credit note is read on the purchases side, so both detail routes
  // have to drop their cache — the note only lives under one of them, but which
  // one isn't known here.
  revalidatePath(`/invoices/purchases/${creditNoteId}`);
  revalidatePath("/invoices");
  revalidatePath("/invoices/purchases");
  revalidatePath("/banking");
  return { ok: true, posted: cashRows([cashTxnId]) };
}

// --- Multi-invoice payment --------------------------------------------------

// The party's open documents, fetched once a party is picked (there is none at
// initial page load). Mirrors getLastOrderAction's read-action shape.
export async function loadOpenInvoicesAction(
  partyId: string,
  direction: "SALE" | "PURCHASE",
): Promise<OpenInvoiceRow[]> {
  if (!partyId) return [];
  return listOpenInvoices(partyId, direction);
}

// ONE real cash movement spread over several invoices. The service already
// modelled this (PaymentAllocation) — registerPayment/payVendor take an
// allocation array and only the single-invoice dialogs ever passed one entry.
// `direction` picks the leg: money in (customer) or money out (vendor).
export async function registerBulkPaymentAction(
  direction: "SALE" | "PURCHASE",
  _prev: BulkPaymentState,
  formData: FormData,
): Promise<BulkPaymentState> {
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? "{}"));
  } catch {
    return { errors: { _form: ["INVALID_PAYLOAD"] } };
  }

  // The reference is its own field, outside the JSON allocation payload.
  const parsed = paymentInputSchema.safeParse({
    ...(raw as object),
    externalRef: formData.get("externalRef") ?? "",
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let cashTxnId: string;
  try {
    cashTxnId =
      direction === "PURCHASE" ? (await payVendor(parsed.data)).id : (await registerPayment(parsed.data)).id;
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  const root = direction === "PURCHASE" ? "/invoices/purchases" : "/invoices";
  revalidatePath(root);
  revalidatePath("/banking");
  // The form navigates itself, once the bank slip (if any) is uploaded — a
  // server redirect here would leave the page before the file could be sent.
  return { ok: true, posted: cashRows([cashTxnId]), redirectTo: root };
}

export type BulkPaymentState = DialogFormState & { redirectTo?: string };

// ===========================================================================
// VENDOR / PURCHASE actions (المشتريات). Same shapes as the sales actions,
// pointed at the /invoices/purchases routes and the PURCHASE-side service functions.
// ===========================================================================

// --- Purchase Order ---------------------------------------------------------

export async function createPurchaseOrderAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? "{}"));
  } catch {
    return { errors: { _form: ["INVALID_PAYLOAD"] } };
  }

  const parsed = orderInputSchema.safeParse(raw);
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let created: Awaited<ReturnType<typeof createPurchaseOrder>>;
  try {
    created = await createPurchaseOrder(await inMain(parsed.data));
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/invoices/purchases/orders");
  // See createOrderAction — land on the PO itself.
  redirect(`/invoices/purchases/orders/${created.id}`);
}

export async function confirmPurchaseOrderAction(id: string): Promise<void> {
  await orSayWhy(`/invoices/purchases/orders/${id}`, confirmOrder(id));
  revalidatePath("/invoices/purchases/orders");
  revalidatePath(`/invoices/purchases/orders/${id}`);
}

export async function cancelPurchaseOrderAction(id: string): Promise<void> {
  await orSayWhy(`/invoices/purchases/orders/${id}`, cancelOrder(id));
  revalidatePath("/invoices/purchases/orders");
  revalidatePath(`/invoices/purchases/orders/${id}`);
}

// The PO builder's live product picker (any active product is purchasable).
export async function searchPurchasableProductsAction(params: {
  q?: string;
  page: number;
}): Promise<SellableProductPage> {
  return searchPurchasableProducts(params);
}

// --- Receipt (goods-in) -----------------------------------------------------

export async function receivePurchaseOrderAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? "{}"));
  } catch {
    return { errors: { _form: ["INVALID_PAYLOAD"] } };
  }

  const parsed = receiptInputSchema.safeParse(raw);
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let invoiceId: string | null = null;
  try {
    ({ invoiceId } = await receivePurchaseOrder(parsed.data));
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    if (error instanceof StockError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/invoices/purchases/orders/${parsed.data.orderId}`);
  revalidatePath("/products/warehouses");
  if (invoiceId) revalidatePath(`/invoices/purchases/${invoiceId}`);
  // Back to wherever the receive button was: the vendor invoice when one exists,
  // otherwise the PO it had to be started from.
  redirect(
    invoiceId
      ? `/invoices/purchases/${invoiceId}`
      : `/invoices/purchases/orders/${parsed.data.orderId}`,
  );
}

// --- PO → Vendor Invoice -----------------------------------------------------

export async function createInvoiceFromPOAction(orderId: string): Promise<void> {
  const invoice = await orSayWhy(`/invoices/purchases/orders/${orderId}`, createInvoiceFromPO(orderId));
  revalidatePath(`/invoices/purchases/orders/${orderId}`);
  revalidatePath("/invoices/purchases");
  redirect(`/invoices/purchases/${invoice.id}`);
}

// --- Vendor invoice validation (records the vendor's invoice number) --------

export async function validateVendorInvoiceAction(
  id: string,
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = vendorInvoiceValidateSchema.safeParse({
    vendorRef: formData.get("vendorRef") ?? "",
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await validateVendorInvoice(id, parsed.data.vendorRef);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/invoices/purchases/${id}`);
  revalidatePath("/invoices/purchases");
  return { ok: true };
}

// --- Pay Vendor -------------------------------------------------------------

export async function payVendorAction(
  invoiceId: string,
  vendorId: string,
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = paymentInputSchema.safeParse({
    customerId: vendorId,
    accountId: formData.get("accountId") ?? "",
    // Empty unless the paying account is in another currency — RateField only
    // renders (and only submits) on a cross-currency pair.
    rate: formData.get("rate") ?? "",
    date: formData.get("date") ?? "",
    note: formData.get("note") ?? "",
    externalRef: formData.get("externalRef") ?? "",
    allocations: [
      {
        invoiceId,
        amount: formData.get("amount") ?? "",
        discountRest: formData.get("discountRest") === "on",
      },
    ],
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let cashTxnId: string;
  try {
    cashTxnId = (await payVendor(parsed.data)).id;
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/invoices/purchases/${invoiceId}`);
  revalidatePath("/invoices/purchases");
  revalidatePath("/banking");
  return { ok: true, posted: cashRows([cashTxnId]) };
}

// --- Landed costs (تكاليف الاستيراد) -----------------------------------------

// The builder posts the whole document (header + cost rows) as one JSON payload,
// same as the order builders — a variable number of rows doesn't survive FormData
// any other way. `landedCostId` rides in a hidden field when editing.
async function runLandedCostSave(
  formData: FormData,
  save: (input: z.infer<typeof landedCostInputSchema>) => Promise<unknown>,
): Promise<FormState> {
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? "{}"));
  } catch {
    return { errors: { _form: ["INVALID_PAYLOAD"] } };
  }

  const parsed = landedCostInputSchema.safeParse(raw);
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await save(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  const path = `/invoices/purchases/${parsed.data.invoiceId}`;
  revalidatePath(path);
  revalidatePath("/invoices/purchases");
  redirect(path);
}

export async function createLandedCostAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  return runLandedCostSave(formData, createLandedCost);
}

export async function updateLandedCostAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const id = String(formData.get("landedCostId") ?? "");
  if (!id) return { errors: { _form: ["REQUIRED"] } };
  return runLandedCostSave(formData, (input) => updateLandedCost(id, input));
}

export async function deleteLandedCostAction(id: string, invoiceId: string) {
  try {
    await deleteLandedCost(id);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    throw error;
  }
  revalidatePath(`/invoices/purchases/${invoiceId}`);
  redirect(`/invoices/purchases/${invoiceId}`);
}

// Paying is a dialog, so it reports `ok` rather than redirecting. Cash moves, so
// the banking pages are revalidated too.
export async function payLandedCostAction(
  landedCostId: string,
  invoiceId: string,
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  // One row per cost being settled, built client-side (each carries its own
  // method and account) and posted as one blob — same shape as the payment
  // dialog's allocations.
  let settlements: unknown = [];
  try {
    settlements = JSON.parse(String(formData.get("settlements") ?? "[]"));
  } catch {
    return { errors: { _form: ["REQUIRED"] } };
  }

  const parsed = landedCostPaymentSchema.safeParse({
    landedCostId,
    date: formData.get("date") ?? "",
    note: formData.get("note") ?? "",
    externalRef: formData.get("externalRef") ?? "",
    settlements,
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let cashTxnIds: string[];
  try {
    ({ cashTxnIds } = await payLandedCost(parsed.data));
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof FxError) return { errors: { _form: [error.code] } };
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/invoices/purchases/${invoiceId}`);
  // The cost's own detail page can pay too, so it has to refresh its
  // Paid/Remaining stats and payment list — not just the invoice it hangs off.
  revalidatePath(`/invoices/purchases/landed-costs/${landedCostId}`);
  revalidatePath("/invoices/purchases/landed-costs");
  revalidatePath("/banking");
  return { ok: true, posted: cashRows(cashTxnIds) };
}
