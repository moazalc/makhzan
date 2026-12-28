import "server-only";
import { getMainCurrency, perMainRateOn } from "@/lib/fx";
import { Prisma, type ProductNature, type BoxType } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { contains, matchesSearch, searchWhere } from "@/lib/search";
import { enforce } from "@/lib/rbac/enforce";
import { nextRef, peekRef } from "@/lib/sequence";
import { getPrimaryImages } from "@/modules/attachments/service";
import {
  availableQuantities,
  getAvailabilityFor,
  matchesStock,
  type ProductAvailability,
  type StockFilter,
} from "./availability";
import type { ProductInput, CategoryInput, ManufacturerInput } from "./schema";
import { reconcileMargin } from "./pricing";
import { productDupeKeys } from "./dedupe";
import { recordHandCost } from "./cost-change";
import { getCurrentUser } from "@/lib/rbac/session";
import { matchedKinds, type DupeKind } from "@/lib/dupe-keys";

// Columns the list may be sorted by (see the sort allowlist contract in §8).
export const PRODUCT_SORTABLE = [
  "ref",
  "label",
  "sellPrice",
  "retailPrice",
  "createdAt",
  // Not a column: worked out per product (see `listByAvailability`).
  "available",
] as const;

// Manufacturers list (flat) sort allowlist.
export const MANUFACTURER_SORTABLE = ["name", "country", "createdAt"] as const;

export type ProductStatusFilter = "active" | "archived";

export type ListProductsParams = ListParams & {
  status?: ProductStatusFilter;
  category?: string;
  manufacturer?: string;
  nature?: string[];
  /** In / out of stock, below minimum, over maximum — by AVAILABLE quantity. */
  stock?: StockFilter;
};

// Rows carry the manufacturer name for the list; detail also pulls categories.
const listInclude = { manufacturer: true } satisfies Prisma.ProductInclude;
const detailInclude = {
  manufacturer: true,
  categories: { include: { category: true } },
} satisfies Prisma.ProductInclude;

/**
 * The representative photo of a product, as a list row carries it. An
 * attachment id and whether a small copy exists — never a path: the picture is
 * fetched from app/api/files like every other private file, which is what keeps
 * the read permission on it.
 */
export type ProductListPhoto = { id: string; hasThumb: boolean };

export type ProductListRow = Prisma.ProductGetPayload<{
  include: typeof listInclude;
}> & {
  /** Main photo if one was chosen, else the oldest — null when there are none. */
  photo: ProductListPhoto | null;
};
export type ProductDetail = Prisma.ProductGetPayload<{ include: typeof detailInclude }>;

/** A list row with its live stock position — what the list SCREEN renders. */
export type ProductRowWithStock = ProductListRow & {
  availability: ProductAvailability;
};

/**
 * Live availability for a page of product ids.
 *
 * Deliberately NOT folded into `listProducts`: the products export runs the
 * same query chunk after chunk to build the import template, which has no stock
 * column, and there is no reason for it to pay two aggregates a chunk. The list
 * screen asks for it explicitly instead — same rule as `getCategoryNamesFor`.
 */
export async function getProductAvailability(productIds: string[]) {
  await enforce("products:read");
  return getAvailabilityFor(productIds);
}

// The authoritative read/write path. Business logic + RBAC live here; queries,
// actions and pages are thin wrappers. Each function starts with
// `enforce("products:<action>")` so access can't be bypassed.

/**
 * The category names of a page of products, keyed by product id.
 *
 * A second query rather than a join on `listInclude`: the list SCREEN does not
 * show categories, and widening every page's query to serve the export would
 * make the common read pay for the rare one. The export calls this after
 * `listProducts` has already bounded the row set.
 */
export async function getCategoryNamesFor(
  productIds: string[],
): Promise<Map<string, string[]>> {
  await enforce("products:read");
  const names = new Map<string, string[]>();
  if (!productIds.length) return names;

  const links = await prisma.productCategoryOnProduct.findMany({
    where: { productId: { in: productIds } },
    select: { productId: true, category: { select: { name: true } } },
  });

  for (const link of links) {
    const list = names.get(link.productId);
    if (list) list.push(link.category.name);
    else names.set(link.productId, [link.category.name]);
  }
  return names;
}

export async function listProducts(params: ListProductsParams) {
  await enforce("products:read");
  const where: Prisma.ProductWhereInput = {
    status: params.status === "archived" ? "ARCHIVED" : "ACTIVE",
  };

  if (params.category) where.categories = { some: { categoryId: params.category } };
  if (params.manufacturer) where.manufacturerId = params.manufacturer;
  if (params.nature?.length) where.nature = { in: params.nature as ProductNature[] };

  const search = searchWhere(params.q, (t) => [
    { label: contains(t) },
    { labelEn: contains(t) },
    { ref: contains(t) },
    { alternativeNumber: contains(t) },
    { oemNumber: contains(t) },
    { barcode: contains(t) },
    { carName: contains(t) },
    { manufacturer: { name: contains(t) } },
    { manufacturer: { nameEn: contains(t) } },
    { categories: { some: { category: { name: contains(t) } } } },
  ]);
  if (search) where.AND = search.AND;

  const byAvailable = params.sort?.field === "available";
  const { rows, total } =
    params.stock || byAvailable
      ? await listByAvailability(where, params)
      : await (async () => {
          const orderBy: Prisma.ProductOrderByWithRelationInput = params.sort
            ? { [params.sort.field]: params.sort.dir }
            : { createdAt: "desc" };
          const [rows, total] = await Promise.all([
            prisma.product.findMany({
              where,
              orderBy,
              skip: offset(params),
              take: params.pageSize,
              include: listInclude,
            }),
            prisma.product.count({ where }),
          ]);
          return { rows, total };
        })();

  // One query for the whole page's photos, after the page is known — a join
  // could not do it anyway, since attachments are addressed by an
  // (entityType, entityId) pair rather than a foreign key.
  const photos = await getPrimaryImages(
    "Product",
    rows.map((row) => row.id),
  );

  return {
    rows: rows.map((row) => ({ ...row, photo: photos.get(row.id) ?? null })),
    total,
  };
}

/**
 * The list when it filters or sorts by AVAILABLE quantity, which is not a
 * column: every product matching the rest of the filters is read (ids only),
 * their availability computed in one statement, then filtered, ordered and
 * paged here. Fine at catalogue scale (hundreds of products); revisit if it
 * reaches tens of thousands.
 */
async function listByAvailability(where: Prisma.ProductWhereInput, params: ListProductsParams) {
  const matching = await prisma.product.findMany({ where, select: { id: true } });
  let rows = await availableQuantities(matching.map((p) => p.id));
  if (params.stock) rows = rows.filter((row) => matchesStock(row, params.stock!));

  const dir = params.sort?.field === "available" && params.sort.dir === "desc" ? -1 : 1;
  rows.sort((a, b) =>
    params.sort?.field === "available"
      ? dir * a.available.comparedTo(b.available) || a.ref.localeCompare(b.ref)
      : a.ref.localeCompare(b.ref),
  );

  const start = offset(params);
  const pageIds = rows.slice(start, start + params.pageSize).map((row) => row.id);
  const page = await prisma.product.findMany({ where: { id: { in: pageIds } }, include: listInclude });
  const byId = new Map(page.map((p) => [p.id, p]));
  return { rows: pageIds.map((id) => byId.get(id)!), total: rows.length };
}

export async function getProduct(id: string): Promise<ProductDetail | null> {
  await enforce("products:read");
  return prisma.product.findUnique({ where: { id }, include: detailInclude });
}

// Summary counts for the dashboard / list headers.
export async function getProductStats() {
  await enforce("products:read");
  const [total, forSale, forPurchase, archived] = await Promise.all([
    prisma.product.count({ where: { status: "ACTIVE" } }),
    prisma.product.count({ where: { status: "ACTIVE", forSale: true } }),
    prisma.product.count({ where: { status: "ACTIVE", forPurchase: true } }),
    prisma.product.count({ where: { status: "ARCHIVED" } }),
  ]);
  return { total, forSale, forPurchase, archived };
}

// Next auto ref, exposed so the create form can pre-fill (and stay editable).
export async function peekNextProductRef(): Promise<string> {
  await enforce("products:create");
  return peekRef("product");
}

export async function createProduct(input: ProductInput) {
  await enforce("products:create");
  const user = await getCurrentUser();
  const perMain = await perMainRateOn(input.currency, new Date());
  const main = await getMainCurrency();
  return prisma.$transaction(async (tx) => {
    const ref = input.ref?.trim() ? input.ref.trim() : await nextRef(tx, "product");
    const product = await tx.product.create({
      data: {
        ref,
        ...toData(input, perMain, main),
        ...(input.manufacturerId
          ? { manufacturer: { connect: { id: input.manufacturerId } } }
          : {}),
        categories: {
          create: input.categoryIds.map((categoryId) => ({
            category: { connect: { id: categoryId } },
          })),
        },
      },
    });
    // A typed cost is a change from "none": record it (same transaction).
    if (input.costPriceMain != null) {
      await recordHandCost(
        tx,
        product.id,
        new Prisma.Decimal(input.costPriceMain).toDecimalPlaces(6),
        "FORM",
        user?.id ?? null,
      );
    }
    return product;
  });
}

export async function updateProduct(id: string, input: ProductInput) {
  await enforce("products:update");
  const user = await getCurrentUser();
  const perMain = await perMainRateOn(input.currency, new Date());
  const main = await getMainCurrency();
  return prisma.$transaction(async (tx) => {
    const before = await tx.product.findUnique({ where: { id }, select: { costPriceMain: true } });
    const product = await tx.product.update({
      where: { id },
      data: {
        ...(input.ref?.trim() ? { ref: input.ref.trim() } : {}),
        ...toData(input, perMain, main),
        manufacturer: input.manufacturerId
          ? { connect: { id: input.manufacturerId } }
          : { disconnect: true },
        // Reset the join rows to exactly the submitted set.
        categories: {
          deleteMany: {},
          create: input.categoryIds.map((categoryId) => ({
            category: { connect: { id: categoryId } },
          })),
        },
      },
    });
    // Only an actual change to the typed cost is recorded (10 vs "10.00" is none).
    const next =
      input.costPriceMain != null
        ? new Prisma.Decimal(input.costPriceMain).toDecimalPlaces(6)
        : null;
    const prev = before?.costPriceMain ?? null;
    const changed = next == null || prev == null ? next !== prev : !next.equals(prev);
    if (changed) await recordHandCost(tx, id, next, "FORM", user?.id ?? null);
    return product;
  });
}

export async function archiveProduct(id: string) {
  await enforce("products:archive");
  return prisma.product.update({ where: { id }, data: { status: "ARCHIVED" } });
}

export async function restoreProduct(id: string) {
  await enforce("products:archive");
  return prisma.product.update({ where: { id }, data: { status: "ACTIVE" } });
}

// Maps validated input to the persisted row. `ref` and `categories` are handled
// by the callers; undefined optionals become explicit null so edits clear them.
//
// The one piece of logic here rather than in the caller: price and margin are
// two views of ONE thing, so they are reconciled before either is stored (see
// reconcileMargin). Typing a price over the calculation restates the margin to
// match it, which is what keeps "what are we making on this part?" answerable
// for every product, including the hand-priced ones.
//
// Exported for the spreadsheet import (lib/import/commit.ts), which writes
// products in bulk and so cannot call `createProduct` per row. Sharing THIS is
// the point: the import inherits the price/margin reconciliation rather than
// reimplementing it, which is what keeps `reconcileMargin` defined once.
//
// `perMain` is today's rate for the list currency ("1 main = N"). The cost is
// typed in the main currency, so a product listed in another one reconciles
// against that cost restated; with no rate, the submitted margin stands.
//
// The cost itself is not in the row: `recordHandCosts` writes it.
export function toData(input: ProductInput, perMain: Prisma.Decimal | null, main: string) {
  const cost =
    input.costPriceMain != null && perMain != null
      ? new Prisma.Decimal(input.costPriceMain).times(perMain)
      : null;
  const price = (v: string | undefined) => (v != null ? new Prisma.Decimal(v) : null);
  const pct = (v: string | undefined) => (v != null ? new Prisma.Decimal(v) : null);
  return {
    label: input.label ?? "",
    labelEn: input.labelEn ?? null,
    description: input.description ?? null,
    alternativeNumber: input.alternativeNumber ?? null,
    oemNumber: input.oemNumber ?? null,
    barcode: input.barcode ?? null,
    // Derived, never submitted. Rebuilt on every write so an edited part
    // number cannot leave a stale key matching the number it used to be.
    // The import shares this function, so imported rows are keyed too — it
    // does not WARN, but it must not create rows the warning cannot see.
    dupeKeys: productDupeKeys(input),
    forSale: input.forSale,
    forPurchase: input.forPurchase,
    nature: input.nature ?? null,
    country: input.country?.toUpperCase() ?? null,
    currency: input.currency,
    sellPrice: input.sellPrice ?? null,
    retailPrice: input.retailPrice ?? null,
    bulkMarginPct: reconcileMargin(cost, price(input.sellPrice), pct(input.bulkMarginPct), input.currency === main),
    retailMarginPct: reconcileMargin(cost, price(input.retailPrice), pct(input.retailMarginPct), input.currency === main),
    priceLocked: input.priceLocked,
    taxRate: input.taxRate ?? null,
    unit: input.unit,
    minStock: input.minStock ?? null,
    maxStock: input.maxStock ?? null,
    size: input.size ?? null,
    sizeUnit: input.sizeUnit ?? null,
    volume: input.volume ?? null,
    volumeUnit: input.volumeUnit ?? null,
    weight: input.weight ?? null,
    weightUnit: input.weightUnit ?? null,
    area: input.area ?? null,
    areaUnit: input.areaUnit ?? null,
    carName: input.carName ?? null,
    position: input.position ?? null,
    side: input.side ?? null,
    boxType: (input.boxType ?? null) as BoxType | null,
    notePublic: input.notePublic ?? null,
    notePrivate: input.notePrivate ?? null,
  };
}

// --- Categories (hierarchical) ----------------------------------------------

export type CategoryNode = {
  id: string;
  name: string;
  nameEn: string | null;
  parentId: string | null;
  depth: number;
  productCount: number;
};

// A category enriched for the admin table: its parent's name (or null at the
// top level) and whether it has children — so the list can label each row as a
// parent or a child without the reader inferring it from indentation alone.
export type CategoryListRow = CategoryNode & {
  parentName: string | null;
  hasChildren: boolean;
};

// Flattened tree (pre-order) with a `depth` for indentation. Used by the list
// filter, the product-form multi-select, and the categories admin page.
export async function listCategoryTree(): Promise<CategoryNode[]> {
  await enforce("products:read");
  return buildCategoryTree();
}

// The categories admin table: the flattened tree enriched with parent names and
// a leaf/branch flag, filtered by `q` and paginated. Order stays pre-order (tree
// grouping) — hierarchy is also made explicit via the parent column, so the rows
// read clearly even when a page boundary splits a parent from its children.
export async function listCategories(
  params: ListParams,
): Promise<{ rows: CategoryListRow[]; total: number }> {
  await enforce("products:read");
  const tree = await buildCategoryTree();
  const nameById = new Map(tree.map((n) => [n.id, n.name]));
  const childCount = new Map<string, number>();
  for (const n of tree) {
    if (n.parentId) childCount.set(n.parentId, (childCount.get(n.parentId) ?? 0) + 1);
  }

  let rows: CategoryListRow[] = tree.map((n) => ({
    ...n,
    parentName: n.parentId ? nameById.get(n.parentId) ?? null : null,
    hasChildren: (childCount.get(n.id) ?? 0) > 0,
  }));

  if (params.q) {
    rows = rows.filter((r) => matchesSearch(params.q, r.name, r.nameEn, r.parentName));
  }

  const total = rows.length;
  rows = rows.slice(offset(params), offset(params) + params.pageSize);
  return { rows, total };
}

// Flat, unpaginated category list for filter chips and pickers — id + both
// names, in tree order.
export async function listCategoryOptions() {
  await enforce("products:read");
  const tree = await buildCategoryTree();
  return tree.map((n) => ({ id: n.id, name: n.name, nameEn: n.nameEn }));
}

async function buildCategoryTree(): Promise<CategoryNode[]> {
  const rows = await prisma.productCategory.findMany({
    orderBy: { name: "asc" },
    include: { _count: { select: { products: true } } },
  });

  const byParent = new Map<string | null, typeof rows>();
  for (const row of rows) {
    const key = row.parentId;
    (byParent.get(key) ?? byParent.set(key, []).get(key)!).push(row);
  }

  const out: CategoryNode[] = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const row of byParent.get(parentId) ?? []) {
      out.push({
        id: row.id,
        name: row.name,
        nameEn: row.nameEn,
        parentId: row.parentId,
        depth,
        productCount: row._count.products,
      });
      walk(row.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export async function createCategory(input: CategoryInput) {
  await enforce("product-categories:manage");
  return prisma.productCategory.create({
    data: {
      name: input.name ?? "",
      nameEn: input.nameEn ?? null,
      parentId: input.parentId ?? null,
    },
  });
}

/**
 * A refusal the categories and manufacturers screens name to the user, rather
 * than a crash or a silent no-op.
 */
export class CatalogError extends Error {
  constructor(
    public code: "CATEGORY_CYCLE" | "MERGE_SELF" | "DUPLICATE_NAME" | "NOT_FOUND",
  ) {
    super(code);
  }
}

/** `id` and every category under it. */
async function categoryAndDescendants(id: string): Promise<Set<string>> {
  const all = await prisma.productCategory.findMany({ select: { id: true, parentId: true } });
  const out = new Set([id]);
  // Repeat until nothing new joins — the tree is small and shallow.
  for (let grew = true; grew; ) {
    grew = false;
    for (const c of all) {
      if (c.parentId && out.has(c.parentId) && !out.has(c.id)) {
        out.add(c.id);
        grew = true;
      }
    }
  }
  return out;
}

export async function updateCategory(id: string, input: CategoryInput) {
  await enforce("product-categories:manage");
  const parentId = input.parentId || null;
  // Under itself or under its own child would cut the branch off the tree —
  // it would stop appearing anywhere. The old guard caught only the first.
  if (parentId && (await categoryAndDescendants(id)).has(parentId)) {
    throw new CatalogError("CATEGORY_CYCLE");
  }
  return prisma.productCategory.update({
    where: { id },
    data: { name: input.name ?? "", nameEn: input.nameEn ?? null, parentId },
  });
}

export async function deleteCategory(id: string) {
  await enforce("product-categories:manage");
  return prisma.productCategory.delete({ where: { id } });
}

/**
 * Fold one category into another: every product filed under `fromId` is filed
 * under `intoId` instead, its sub-categories move under `intoId`, and `fromId`
 * goes. The alternative to a delete that strips the category off every product
 * — the usual reason to remove a category is that it duplicates another.
 */
export async function mergeCategory(fromId: string, intoId: string) {
  await enforce("product-categories:manage");
  if (fromId === intoId) throw new CatalogError("MERGE_SELF");
  // Into its own sub-category would leave that sub-category parented to a
  // category that no longer exists.
  if ((await categoryAndDescendants(fromId)).has(intoId)) throw new CatalogError("CATEGORY_CYCLE");

  return prisma.$transaction(async (tx) => {
    const links = await tx.productCategoryOnProduct.findMany({
      where: { categoryId: fromId },
      select: { productId: true },
    });
    // A product already in both keeps its one link to the survivor.
    await tx.productCategoryOnProduct.createMany({
      data: links.map((l) => ({ productId: l.productId, categoryId: intoId })),
      skipDuplicates: true,
    });
    await tx.productCategory.updateMany({ where: { parentId: fromId }, data: { parentId: intoId } });
    await tx.productCategory.delete({ where: { id: fromId } });
    return { moved: links.length };
  });
}

// --- Manufacturers ----------------------------------------------------------

const manufacturerListInclude = {
  _count: { select: { products: true } },
} satisfies Prisma.ManufacturerInclude;

export type ManufacturerListRow = Prisma.ManufacturerGetPayload<{
  include: typeof manufacturerListInclude;
}>;

export async function listManufacturers(params: ListParams) {
  await enforce("products:read");
  const where: Prisma.ManufacturerWhereInput = {};
  const search = searchWhere(params.q, (t) => [
    { name: contains(t) },
    { nameEn: contains(t) },
    { country: contains(t) },
  ]);
  if (search) where.AND = search.AND;

  const orderBy: Prisma.ManufacturerOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { name: "asc" };

  const [rows, total] = await Promise.all([
    prisma.manufacturer.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: manufacturerListInclude,
    }),
    prisma.manufacturer.count({ where }),
  ]);

  return { rows, total };
}

// Lightweight {id, name} list for the product form's manufacturer dropdown.
export async function listManufacturerOptions() {
  await enforce("products:read");
  return prisma.manufacturer.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true, nameEn: true },
  });
}

export async function createManufacturer(input: ManufacturerInput) {
  await enforce("manufacturers:manage");
  return prisma.manufacturer.create({
    data: {
      name: input.name ?? "",
      nameEn: input.nameEn ?? null,
      country: input.country?.toUpperCase() ?? null,
      note: input.note ?? null,
    },
  });
}

export async function updateManufacturer(id: string, input: ManufacturerInput) {
  await enforce("manufacturers:manage");
  try {
    return await prisma.manufacturer.update({
      where: { id },
      data: {
        name: input.name ?? "",
        nameEn: input.nameEn ?? null,
        country: input.country?.toUpperCase() ?? null,
        note: input.note ?? null,
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new CatalogError("DUPLICATE_NAME");
    }
    throw error;
  }
}

export async function deleteManufacturer(id: string) {
  await enforce("manufacturers:manage");
  return prisma.manufacturer.delete({ where: { id } });
}

/**
 * Fold one manufacturer into another: its products move to `intoId` and it
 * goes. What "Bosch" and "BOSCH" typed a year apart actually need — a delete
 * would leave every one of those products with no make at all.
 */
export async function mergeManufacturer(fromId: string, intoId: string) {
  await enforce("manufacturers:manage");
  if (fromId === intoId) throw new CatalogError("MERGE_SELF");
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.product.updateMany({
      where: { manufacturerId: fromId },
      data: { manufacturerId: intoId },
    });
    await tx.manufacturer.delete({ where: { id: fromId } });
    return { moved: count };
  });
}


// --- Duplicate detection ----------------------------------------------------

/** How many matches a warning shows. A list longer than this is not a warning. */
const DUPLICATE_LIMIT = 5;

export type ProductDuplicate = {
  id: string;
  ref: string;
  label: string;
  status: "ACTIVE" | "ARCHIVED";
  /** Which kinds of field matched, so the warning can say why. */
  matchedOn: DupeKind[];
};

/**
 * Products that look like the one being created. ADVISORY — nothing here
 * refuses a write, and the caller may ignore the answer. Two genuinely
 * different parts can share a label (`فلتر زيت` describes hundreds), which is
 * exactly why this warns rather than blocks.
 *
 * Archived products are included: a part somebody archived is still in the
 * catalogue, and re-creating it loses the cost history attached to the old row.
 *
 * No `enforce` — see the note on `findPartyDuplicates`; it runs as part of a
 * create the caller is already permitted to make.
 */
export async function findProductDuplicates(
  input: ProductInput,
): Promise<ProductDuplicate[]> {
  const keys = productDupeKeys(input);
  if (keys.length === 0) return [];

  const rows = await prisma.product.findMany({
    where: { dupeKeys: { hasSome: keys } },
    select: { id: true, ref: true, label: true, status: true, dupeKeys: true },
    orderBy: { createdAt: "asc" },
    take: DUPLICATE_LIMIT,
  });

  const submitted = new Set(keys);
  return rows.map((row) => ({
    id: row.id,
    ref: row.ref,
    label: row.label,
    status: row.status,
    matchedOn: matchedKinds(row.dupeKeys, submitted),
  }));
}
