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
