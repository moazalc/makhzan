"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@/lib/generated/prisma/client";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { isPeriodClosed } from "@/lib/ledger/shadow";
import {
  warehouseInputSchema,
  warehouseFormToRaw,
  receiveStockSchema,
  adjustStockSchema,
  transferInputSchema,
} from "./schema";
import {
  createWarehouse,
  updateWarehouse,
  archiveWarehouse,
  restoreWarehouse,
  receiveStock,
  adjustStock,
  createTransfer,
  StockError,
} from "./service";

export type FormState = { errors?: Record<string, string[]> };
// Stock ops stay on the page (dialogs): `ok` lets the client close + toast.
export type StockFormState = { ok?: boolean; errors?: Record<string, string[]> };

function fieldErrors(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path[0]?.toString() ?? "_form";
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

const FORBIDDEN_STATE: FormState = { errors: { _form: ["FORBIDDEN"] } };

// A P2002 is a unique-constraint hit — for warehouses/transfers that's `ref`.
function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
  );
}

// --- Warehouse CRUD ---------------------------------------------------------

export async function createWarehouseAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = warehouseInputSchema.safeParse(warehouseFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let created;
  try {
    created = await createWarehouse(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/products/warehouses");
  redirect(`/products/warehouses/${created.id}`);
}

export async function updateWarehouseAction(
  id: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = warehouseInputSchema.safeParse(warehouseFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await updateWarehouse(id, parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/products/warehouses");
  revalidatePath(`/products/warehouses/${id}`);
  redirect(`/products/warehouses/${id}`);
}

export async function archiveWarehouseAction(id: string): Promise<void> {
  await archiveWarehouse(id);
  revalidatePath("/products/warehouses");
  redirect("/products/warehouses");
}

export async function restoreWarehouseAction(id: string): Promise<void> {
  await restoreWarehouse(id);
  revalidatePath("/products/warehouses");
  revalidatePath(`/products/warehouses/${id}`);
  redirect(`/products/warehouses/${id}`);
}

// --- Stock operations (dialogs) ---------------------------------------------

export async function receiveStockAction(
  _prev: StockFormState,
  formData: FormData,
): Promise<StockFormState> {
  const parsed = receiveStockSchema.safeParse({
    productId: formData.get("productId") ?? "",
    warehouseId: formData.get("warehouseId") ?? "",
    quantity: formData.get("quantity") ?? "",
    unitCost: formData.get("unitCost") ?? "",
    initial: formData.get("initial") === "on",
    reason: formData.get("reason") ?? "",
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await receiveStock(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    throw error;
  }

  revalidatePath("/products/warehouses");
  revalidatePath(`/products/warehouses/${parsed.data.warehouseId}`);
  revalidatePath(`/products/${parsed.data.productId}`);
  return { ok: true };
}

export async function adjustStockAction(
  _prev: StockFormState,
  formData: FormData,
): Promise<StockFormState> {
  const parsed = adjustStockSchema.safeParse({
    productId: formData.get("productId") ?? "",
    warehouseId: formData.get("warehouseId") ?? "",
    // Absent when the user never picked a side — the field has no default, so
    // an unstated direction must fail rather than resolve to one.
    direction: formData.get("direction") ?? undefined,
    quantity: formData.get("quantity") ?? "",
    reasonCode: formData.get("reasonCode") ?? undefined,
    reason: formData.get("reason") ?? "",
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await adjustStock(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof StockError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath("/products/warehouses");
  revalidatePath(`/products/warehouses/${parsed.data.warehouseId}`);
  revalidatePath(`/products/${parsed.data.productId}`);
  return { ok: true };
}

// --- Transfer (standalone builder) ------------------------------------------

// The client serializes the whole transfer (from/to + dynamic lines) into a
// single JSON `payload` field, so the many-line shape survives FormData.
export async function createTransferAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? "{}"));
  } catch {
    return { errors: { _form: ["INVALID_PAYLOAD"] } };
  }

  const parsed = transferInputSchema.safeParse(raw);
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await createTransfer(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof StockError) return { errors: { _form: [error.code] } };
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/products/warehouses");
  revalidatePath("/products/warehouses/movements");
  revalidatePath(`/products/warehouses/${parsed.data.fromWarehouseId}`);
  revalidatePath(`/products/warehouses/${parsed.data.toWarehouseId}`);
  redirect(`/products/warehouses/${parsed.data.toWarehouseId}?tab=movements`);
}
