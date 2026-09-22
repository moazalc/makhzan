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
  findProductDuplicates,
  type ProductDuplicate,
  updateProduct,
  archiveProduct,
  restoreProduct,
  createCategory,
  updateCategory,
  deleteCategory,
  mergeCategory,
  createManufacturer,
  updateManufacturer,
  deleteManufacturer,
  mergeManufacturer,
  CatalogError,
} from "./service";
import { repriceProducts } from "./reprice";
import { repricePayloadSchema } from "./schema";
import { syncProductPhotos, type IncomingPhoto } from "./photos";

/**
 * What the photo strip reports back after a save, BY INDEX.
 *
 * By index and not by filename, because the form has to rewrite the drafts it
 * successfully stored into stored photos — otherwise a retry after a partial
 * failure would upload them a second time — and three photos off a phone are
 * all called "image.jpg".
 */
export type PhotoSyncState = {
  uploaded?: { index: number; id: string }[];
  failed?: { index: number; name: string }[];
  error?: "FORBIDDEN" | "UNKNOWN";
};

export type ProductFormState = {
  errors?: Record<string, string[]>;
  /**
   * The id of the product just created. The create action CANNOT redirect the
   * way the others do: the browser is holding photos that have nowhere to go
   * until the product exists, so it needs the id back in order to upload them
   * and only then navigate. See product-photos-field.tsx.
   */
  createdId?: string;
  /** As above, for edits: the form navigates once the photos are applied. */
  savedId?: string;
  /**
   * Products that look like the one just submitted. Present ONLY on the first
   * submit that finds any — the form shows them and resubmits with
   * `confirmDuplicate`, which creates. Not an error: the submission was valid,
   * which is why it does not live under `errors`.
   *
   * Distinct from `errors._form = ["DUPLICATE"]`, which is the unique-constraint
   * hit on `ref`/`barcode` — that one is a refusal by the database and there is
   * no overriding it.
   */
  duplicates?: ProductDuplicate[];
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

  if (formData.get("confirmDuplicate") !== "1") {
    let duplicates: ProductDuplicate[] = [];
    try {
      duplicates = await findProductDuplicates(parsed.data);
    } catch (error) {
      if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
      throw error;
    }
    if (duplicates.length > 0) return { duplicates };
  }

  let created;
  try {
    created = await createProduct(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/products");
  return { createdId: created.id };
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
  return { savedId: id };
}

/**
 * Apply the product form's queued photo changes, once the product is known to
 * exist. Called by the form immediately after a successful save — never on its
 * own, and never before.
 *
 * Reports failures rather than throwing them. The product is already saved by
 * the time this runs; the form shows "2 photos could not be uploaded" and the
 * user retries those, instead of losing an edit they have already been told
 * succeeded.
 */
export async function syncProductPhotosAction(
  formData: FormData,
): Promise<PhotoSyncState> {
  const productId = formData.get("productId");
  if (typeof productId !== "string" || productId === "") {
    return { error: "UNKNOWN" };
  }

  // Files are paired by index — `file-0` with `thumb-0` — rather than by two
  // parallel repeated fields, because a browser that could not make one
  // thumbnail would silently shift every later pairing by one.
  const added: IncomingPhoto[] = [];
  for (let index = 0; ; index += 1) {
    const file = formData.get(`file-${index}`);
    if (!(file instanceof File)) break;
    if (file.size === 0) continue;
    const thumb = formData.get(`thumb-${index}`);
    added.push({
      file,
      thumb: thumb instanceof File && thumb.size > 0 ? thumb : null,
      index,
    });
  }

  const removeIds = formData
    .getAll("remove")
    .filter((value): value is string => typeof value === "string" && value !== "");

  try {
    const result = await syncProductPhotos({
      productId,
      removeIds,
      added,
      primary: parsePrimary(formData.get("primary")),
    });
    revalidatePath("/products");
    revalidatePath(`/products/${productId}`);
    return { uploaded: result.uploaded, failed: result.failed };
  } catch (error) {
    if (error instanceof ForbiddenError) return { error: "FORBIDDEN" };
    throw error;
  }
}

/**
 * `existing:<attachmentId>` or `new:<index>` — the browser cannot name an id
 * for a file it has not uploaded yet, so a new photo is addressed by its
 * position in this submission.
 */
function parsePrimary(value: FormDataEntryValue | null) {
  if (typeof value !== "string" || value === "") return null;
  const [kind, rest] = [value.slice(0, value.indexOf(":")), value.slice(value.indexOf(":") + 1)];
  if (kind === "existing" && rest) return { existing: rest };
  if (kind === "new") {
    const index = Number(rest);
    if (Number.isInteger(index) && index >= 0) return { new: index };
  }
  return null;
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

/**
 * What the category and manufacturer dialogs get back. `ok` closes the dialog;
 * `error` is a code the dialog names — a duplicate name used to vanish into a
 * redirect with nothing saved and nothing said.
 */
export type CatalogFormState = { ok?: boolean; error?: string };

async function catalogCall(run: () => Promise<unknown>, path: string): Promise<CatalogFormState> {
  try {
    await run();
  } catch (error) {
    if (error instanceof CatalogError) return { error: error.code };
    if (error instanceof ForbiddenError) return { error: "FORBIDDEN" };
    if (isUniqueViolation(error)) return { error: "DUPLICATE_NAME" };
    throw error;
  }
  revalidatePath(path);
  revalidatePath("/products");
  return { ok: true };
}

/** Create (no `id`) or edit a category, from its dialog. */
export async function saveCategoryAction(
  _state: CatalogFormState,
  formData: FormData,
): Promise<CatalogFormState> {
  const parsed = categoryInputSchema.safeParse({
    name: formData.get("name") ?? "",
    nameEn: formData.get("nameEn") ?? "",
    parentId: formData.get("parentId") ?? "",
  });
  if (!parsed.success || !parsed.data.name) return { error: "REQUIRED" };
  const id = (formData.get("id") as string | null) || null;
  return catalogCall(
    () => (id ? updateCategory(id, parsed.data) : createCategory(parsed.data)),
    "/products/categories",
  );
}

export async function mergeCategoryAction(fromId: string, intoId: string): Promise<CatalogFormState> {
  return catalogCall(() => mergeCategory(fromId, intoId), "/products/categories");
}

/** Create (no `id`) or edit a manufacturer, from its dialog. */
export async function saveManufacturerAction(
  _state: CatalogFormState,
  formData: FormData,
): Promise<CatalogFormState> {
  const parsed = manufacturerInputSchema.safeParse({
    name: formData.get("name") ?? "",
    nameEn: formData.get("nameEn") ?? "",
    country: formData.get("country") ?? "",
    note: formData.get("note") ?? "",
  });
  if (!parsed.success || !parsed.data.name) return { error: "REQUIRED" };
  const id = (formData.get("id") as string | null) || null;
  return catalogCall(
    () => (id ? updateManufacturer(id, parsed.data) : createManufacturer(parsed.data)),
    "/products/manufacturers",
  );
}

export async function mergeManufacturerAction(
  fromId: string,
  intoId: string,
): Promise<CatalogFormState> {
  return catalogCall(() => mergeManufacturer(fromId, intoId), "/products/manufacturers");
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
