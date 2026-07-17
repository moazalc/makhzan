"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@/lib/generated/prisma/client";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { StockError } from "@/modules/warehouses/service";
import { orderInputSchema, deliveryInputSchema, paymentInputSchema } from "./schema";
import {
  createOrder,
  confirmOrder,
  cancelOrder,
  createInvoiceFromOrder,
  validateInvoice,
  deliverInvoice,
  registerPayment,
  searchSellableProducts,
  getLastOrderForCustomer,
  InvoiceError,
  type SellableProductPage,
  type LastOrderSummary,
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
