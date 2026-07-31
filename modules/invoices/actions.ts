"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@/lib/generated/prisma/client";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { StockError } from "@/modules/warehouses/service";
import { BankError } from "@/modules/banking/service";
import {
  orderInputSchema,
  deliveryInputSchema,
  paymentInputSchema,
  vendorInvoiceValidateSchema,
  receiptInputSchema,
  creditNoteInputSchema,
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
  deliverInvoice,
  registerPayment,
  searchSellableProducts,
  getLastOrderForCustomer,
  createPurchaseOrder,
  receivePurchaseOrder,
  createInvoiceFromPO,
  validateVendorInvoice,
  payVendor,
  searchPurchasableProducts,
  listOpenInvoices,
  createCreditNote,
  validateCreditNote,
  refundCreditNote,
  createLandedCost,
  updateLandedCost,
  deleteLandedCost,
  payLandedCost,
  InvoiceError,
  type SellableProductPage,
  type LastOrderSummary,
  type OpenInvoiceRow,
} from "./service";

export type FormState = { errors?: Record<string, string[]> };
// Dialogs use `ok` so the client can close + toast on success.
export type DialogFormState = { ok?: boolean; errors?: Record<string, string[]> };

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

  try {
    await createOrder(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/invoices/orders");
  redirect("/invoices/orders");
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
  return runDraftUpdate(formData, updateOrder, (id) => `/invoices/orders/${id}`);
}

export async function updatePurchaseOrderAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  return runDraftUpdate(
    formData,
    updatePurchaseOrder,
    (id) => `/invoices/purchases/orders/${id}`,
  );
}

export async function updateInvoiceAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  return runDraftUpdate(formData, updateInvoice, (id) => `/invoices/${id}`);
}

export async function updateVendorInvoiceAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  return runDraftUpdate(
    formData,
    updateVendorInvoice,
    (id) => `/invoices/purchases/${id}`,
  );
}

// Status transitions from the order detail (soft reservation on/off). Void
// actions — permission/state errors bubble to the error boundary (the buttons
// are only rendered when valid).
export async function confirmOrderAction(id: string): Promise<void> {
  await confirmOrder(id);
  revalidatePath("/invoices/orders");
  revalidatePath(`/invoices/orders/${id}`);
}

export async function cancelOrderAction(id: string): Promise<void> {
  await cancelOrder(id);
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
  const invoice = await createInvoiceFromOrder(orderId);
  revalidatePath(`/invoices/orders/${orderId}`);
  revalidatePath("/invoices");
  redirect(`/invoices/${invoice.id}`);
}

// --- Invoice validation -----------------------------------------------------

export async function validateInvoiceAction(id: string): Promise<void> {
  await validateInvoice(id);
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
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    if (error instanceof StockError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/invoices/${parsed.data.invoiceId}`);
  revalidatePath("/products/warehouses");
  redirect(`/invoices/${parsed.data.invoiceId}`);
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
    allocations: [{ invoiceId, amount: formData.get("amount") ?? "" }],
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await registerPayment(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/invoices/${invoiceId}`);
  revalidatePath("/invoices");
  revalidatePath("/banking");
  return { ok: true };
}

// --- Credit notes (إشعار دائن) ----------------------------------------------

// Builds the DRAFT credit note and lands the user on it, so the reversal can be
// reviewed before it touches the ledger or the shelf.
export async function createCreditNoteAction(
  direction: "SALE" | "PURCHASE",
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? "{}"));
  } catch {
    return { errors: { _form: ["INVALID_PAYLOAD"] } };
  }

  const parsed = creditNoteInputSchema.safeParse(raw);
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let created: { id: string };
  try {
    created = await createCreditNote(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    throw error;
  }

  const root = direction === "PURCHASE" ? "/invoices/purchases" : "/invoices";
  revalidatePath(root);
  redirect(`${root}/${created.id}`);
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
  const warehouseId = String(formData.get("warehouseId") ?? "").trim() || null;
  try {
    await validateCreditNote(id, { returnToStock, warehouseId });
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    if (error instanceof StockError) return { errors: { _form: [error.code] } };
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath("/invoices");
  revalidatePath("/invoices/purchases");
  revalidatePath("/banking");
  return { ok: true };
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
    date: formData.get("date") ?? "",
    note: formData.get("note") ?? "",
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await refundCreditNote(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/invoices/${creditNoteId}`);
  revalidatePath("/invoices");
  revalidatePath("/banking");
  return { ok: true };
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
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? "{}"));
  } catch {
    return { errors: { _form: ["INVALID_PAYLOAD"] } };
  }

  const parsed = paymentInputSchema.safeParse(raw);
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    if (direction === "PURCHASE") await payVendor(parsed.data);
    else await registerPayment(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  const root = direction === "PURCHASE" ? "/invoices/purchases" : "/invoices";
  revalidatePath(root);
  revalidatePath("/banking");
  redirect(root);
}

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

  try {
    await createPurchaseOrder(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/invoices/purchases/orders");
  redirect("/invoices/purchases/orders");
}

export async function confirmPurchaseOrderAction(id: string): Promise<void> {
  await confirmOrder(id);
  revalidatePath("/invoices/purchases/orders");
  revalidatePath(`/invoices/purchases/orders/${id}`);
}

export async function cancelPurchaseOrderAction(id: string): Promise<void> {
  await cancelOrder(id);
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
  const invoice = await createInvoiceFromPO(orderId);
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
    allocations: [{ invoiceId, amount: formData.get("amount") ?? "" }],
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await payVendor(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/invoices/purchases/${invoiceId}`);
  revalidatePath("/invoices/purchases");
  revalidatePath("/banking");
  return { ok: true };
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
  const parsed = landedCostPaymentSchema.safeParse({
    landedCostId,
    accountId: formData.get("accountId") ?? "",
    amount: formData.get("amount") ?? "",
    rate: formData.get("rate") ?? "",
    date: formData.get("date") ?? "",
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await payLandedCost(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof InvoiceError) return { errors: { _form: [error.code] } };
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/invoices/purchases/${invoiceId}`);
  revalidatePath("/banking");
  return { ok: true };
}
