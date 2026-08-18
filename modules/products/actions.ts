"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@/lib/generated/prisma/client";
import { ForbiddenError } from "@/lib/rbac/enforce";
import {
  productInputSchema,
  productFormToRaw,
  categoryInputSchema,
  manufacturerInputSchema,
} from "./schema";
import {
  createProduct,
  updateProduct,
  archiveProduct,
  restoreProduct,
  createCategory,
  deleteCategory,
  createManufacturer,
  deleteManufacturer,
} from "./service";
import { repriceProducts } from "./reprice";
import { repricePayloadSchema } from "./schema";

export type ProductFormState = {
  errors?: Record<string, string[]>;
};

function fieldErrors(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path[0]?.toString() ?? "_form";
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

const FORBIDDEN_STATE: ProductFormState = { errors: { _form: ["FORBIDDEN"] } };

// A P2002 is a unique-constraint hit — for products that's `ref` or `barcode`.
function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
  );
}

export async function createProductAction(
  _prev: ProductFormState,
  formData: FormData,
): Promise<ProductFormState> {
  const parsed = productInputSchema.safeParse(productFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let created;
  try {
    created = await createProduct(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/products");
  redirect(`/products/${created.id}`);
}

export async function updateProductAction(
  id: string,
  _prev: ProductFormState,
  formData: FormData,
): Promise<ProductFormState> {
  const parsed = productInputSchema.safeParse(productFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await updateProduct(id, parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/products");
  revalidatePath(`/products/${id}`);
  redirect(`/products/${id}`);
}

export async function archiveProductAction(id: string): Promise<void> {
  await archiveProduct(id);
  revalidatePath("/products");
  redirect("/products");
}

export async function restoreProductAction(id: string): Promise<void> {
  await restoreProduct(id);
  revalidatePath("/products");
  revalidatePath(`/products/${id}`);
  redirect(`/products/${id}`);
}

// --- Category & Manufacturer management (simple progressive-enhancement forms) ---

export async function createCategoryAction(formData: FormData): Promise<void> {
  const parsed = categoryInputSchema.safeParse({
    name: formData.get("name") ?? "",
    nameEn: formData.get("nameEn") ?? "",
    parentId: formData.get("parentId") ?? "",
  });
  if (parsed.success && parsed.data.name) {
    await createCategory(parsed.data);
    revalidatePath("/products/categories");
  }
  redirect("/products/categories");
}

export async function deleteCategoryAction(id: string): Promise<void> {
  await deleteCategory(id);
  revalidatePath("/products/categories");
  redirect("/products/categories");
}

export async function createManufacturerAction(formData: FormData): Promise<void> {
  const parsed = manufacturerInputSchema.safeParse({
    name: formData.get("name") ?? "",
    nameEn: formData.get("nameEn") ?? "",
    country: formData.get("country") ?? "",
    note: formData.get("note") ?? "",
  });
  if (parsed.success && parsed.data.name) {
    try {
      await createManufacturer(parsed.data);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
    revalidatePath("/products/manufacturers");
  }
  redirect("/products/manufacturers");
}

export async function deleteManufacturerAction(id: string): Promise<void> {
  await deleteManufacturer(id);
  revalidatePath("/products/manufacturers");
  redirect("/products/manufacturers");
}

// --- Repricing ---------------------------------------------------------------

export type RepriceFormState = {
  /** Rendered as a summary line: how many changed, how many were left alone. */
  result?: { updated: number; skipped: number };
  error?: string;
};

/**
 * Apply the margins on a reprice screen.
 *
 * The rows arrive as a JSON payload rather than as one form field per product
 * because the screen can carry a container's worth of parts, and `p_<id>_bulk`
 * naming would put the row/product relationship in a string that nothing
 * validates. Same call the order builders make with their line payloads.
 */
export async function repriceAction(
  _state: RepriceFormState,
  formData: FormData,
): Promise<RepriceFormState> {
  const parsed = repricePayloadSchema.safeParse(
    safeJson(formData.get("payload") as string | null),
  );
  if (!parsed.success) return { error: "INVALID_PAYLOAD" };
  if (parsed.data.items.length === 0) return { result: { updated: 0, skipped: 0 } };

  try {
    const result = await repriceProducts(parsed.data.items);
    // Prices reach the catalogue picker, the product list and the detail pages,
    // so the whole products tree is revalidated rather than guessing which of
    // them the user will look at next.
    revalidatePath("/products");
    revalidatePath("/invoices");
    return { result: { updated: result.updated, skipped: result.skipped.length } };
  } catch (error) {
    if (error instanceof ForbiddenError) return { error: "FORBIDDEN" };
    throw error;
  }
}

function safeJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
