import "server-only";
import { postSource } from "@/lib/ledger/shadow";
import {
  Prisma,
  type StockAdjustReason,
  type StockMovementType,
} from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { enforce } from "@/lib/rbac/enforce";
import { getCurrentUser } from "@/lib/rbac/session";
import { rateRowOn, toBase } from "@/lib/fx";
import { MEASURE_CURRENCY } from "@/lib/measure";
import { getSettings } from "@/modules/settings/service";
import { nextRef, peekRef } from "@/lib/sequence";
import type {
  WarehouseInput,
  ReceiveStockInput,
  AdjustStockInput,
  TransferInput,
} from "./schema";
import { contains, searchWhere } from "@/lib/search";
// A leaf module (no server-only, no prisma) — safe to import from here without
// creating a cycle with the invoices service, which imports `applyMovement`.
import { invoiceHref } from "@/modules/invoices/href";

// Domain error with a short CODE the action layer maps to a localized message.
// Distinct from Prisma/validation errors so callers can branch on `code`.
export class StockError extends Error {
  constructor(public readonly code: "INSUFFICIENT_STOCK" | "SAME_WAREHOUSE") {
    super(code);
    this.name = "StockError";
  }
}

// Sort allowlists (see the contract in architecture §8).
export const WAREHOUSE_SORTABLE = ["ref", "name", "createdAt"] as const;
export const MOVEMENT_SORTABLE = ["createdAt"] as const;
// One product's stock, warehouse by warehouse (product detail → Warehouses tab).
export const PRODUCT_STOCK_SORTABLE = ["warehouse", "quantity"] as const;

export type WarehouseStatusFilter = "active" | "archived";

export type ListWarehousesParams = ListParams & {
  status?: WarehouseStatusFilter;
};

// The authoritative read/write path. Business logic + RBAC live here; actions
// and pages are thin wrappers. Every function starts with `enforce(...)`.

// --- Warehouses (CRUD) ------------------------------------------------------

const warehouseListInclude = {
  _count: { select: { stockLevels: true } },
} satisfies Prisma.WarehouseInclude;

export type WarehouseListRow = Prisma.WarehouseGetPayload<{
  include: typeof warehouseListInclude;
}>;

export async function listWarehouses(params: ListWarehousesParams) {
  await enforce("warehouses:read");
  const where: Prisma.WarehouseWhereInput = {
    status: params.status === "archived" ? "ARCHIVED" : "ACTIVE",
  };

  const search = searchWhere(params.q, (t) => [
    { name: contains(t) },
    { nameEn: contains(t) },
    { ref: contains(t) },
    { city: contains(t) },
  ]);
  if (search) where.AND = search.AND;

  const orderBy: Prisma.WarehouseOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [rows, total] = await Promise.all([
    prisma.warehouse.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: warehouseListInclude,
    }),
    prisma.warehouse.count({ where }),
  ]);

  return { rows, total };
}

/**
 * The warehouses list's two figures, for a page of warehouses at once: stock
 * value at average cost (with how many parts had no cost to value), and how
 * many of the parts held there are below their minimum. Behind `stock:read`,
 * which the list itself does not need — the page asks only when it may.
 */
export async function getWarehouseFigures(warehouseIds: string[]) {
  await enforce("stock:read");
  if (warehouseIds.length === 0) return new Map<string, WarehouseFigures>();
  const [values, below] = await Promise.all([
    prisma.$queryRaw<{ id: string; value: Prisma.Decimal | null; uncosted: bigint }[]>`
      SELECT sl."warehouseId" AS id,
             SUM(sl."quantity" * p."costPriceMain") AS value,
             COUNT(*) FILTER (WHERE p."costPriceMain" IS NULL) AS uncosted
      FROM "StockLevel" sl
      JOIN "Product" p ON p."id" = sl."productId"
      WHERE sl."warehouseId" IN (${Prisma.join(warehouseIds)})
        AND sl."quantity" > 0
      GROUP BY sl."warehouseId"
    `,
    productsBelowMinimum(),
  ]);
  const lowByWarehouse = below.length
    ? await prisma.stockLevel.groupBy({
        by: ["warehouseId"],
        where: { warehouseId: { in: warehouseIds }, productId: { in: below } },
        _count: { _all: true },
      })
    : [];
  const out = new Map<string, WarehouseFigures>();
  for (const id of warehouseIds) {
    const v = values.find((r) => r.id === id);
    out.set(id, {
      value: (v?.value ?? new Prisma.Decimal(0)).toString(),
      uncosted: Number(v?.uncosted ?? 0),
      belowMin: lowByWarehouse.find((l) => l.warehouseId === id)?._count._all ?? 0,
    });
  }
  return out;
}

export type WarehouseFigures = { value: string; uncosted: number; belowMin: number };

export async function getWarehouse(id: string) {
  await enforce("warehouses:read");
  return prisma.warehouse.findUnique({ where: { id } });
}

// Lightweight {id, ref, name} list for form dropdowns (transfer source/dest).
export async function listWarehouseOptions() {
  await enforce("warehouses:read");
  return prisma.warehouse.findMany({
    where: { status: "ACTIVE" },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    select: { id: true, ref: true, name: true, isDefault: true },
  });
}

// Next auto ref, exposed so the create form can pre-fill (and stay editable).
export async function peekNextWarehouseRef(): Promise<string> {
  await enforce("warehouses:create");
  return peekRef("warehouse");
}

export async function createWarehouse(input: WarehouseInput) {
  await enforce("warehouses:create");
  return prisma.$transaction(async (tx) => {
    const ref = input.ref?.trim() ? input.ref.trim() : await nextRef(tx, "warehouse");
    // At most one default warehouse — clear the others when this one claims it.
    if (input.isDefault) {
      await tx.warehouse.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    }
    return tx.warehouse.create({ data: { ref, ...toWarehouseData(input) } });
  });
}

export async function updateWarehouse(id: string, input: WarehouseInput) {
  await enforce("warehouses:update");
  return prisma.$transaction(async (tx) => {
    if (input.isDefault) {
      await tx.warehouse.updateMany({
        where: { isDefault: true, id: { not: id } },
        data: { isDefault: false },
      });
    }
    return tx.warehouse.update({
      where: { id },
      data: {
        ...(input.ref?.trim() ? { ref: input.ref.trim() } : {}),
        ...toWarehouseData(input),
      },
    });
  });
}

export async function archiveWarehouse(id: string) {
  await enforce("warehouses:archive");
  return prisma.warehouse.update({
    where: { id },
    data: { status: "ARCHIVED", isDefault: false },
  });
}

export async function restoreWarehouse(id: string) {
  await enforce("warehouses:archive");
  return prisma.warehouse.update({ where: { id }, data: { status: "ACTIVE" } });
}

function toWarehouseData(input: WarehouseInput) {
  return {
    name: input.name ?? "",
    nameEn: input.nameEn ?? null,
    isDefault: input.isDefault,
    addressLine1: input.addressLine1 ?? null,
    addressLine2: input.addressLine2 ?? null,
    city: input.city ?? null,
    state: input.state ?? null,
    country: input.country?.toUpperCase() ?? null,
    note: input.note ?? null,
  };
}

// --- Stock levels & movements (reads) ---------------------------------------

const stockLevelInclude = {
  product: {
    select: {
      id: true,
      ref: true,
      label: true,
      unit: true,
      oemNumber: true,
      costPriceBase: true,
      costPriceMain: true,
      sellPrice: true,
      currency: true,
      manufacturer: { select: { name: true } },
      categories: { select: { category: { select: { name: true } } } },
    },
  },
  warehouse: { select: { id: true, ref: true, name: true } },
} satisfies Prisma.StockLevelInclude;

export type StockLevelRow = Prisma.StockLevelGetPayload<{
  include: typeof stockLevelInclude;
}>;

// Current on-hand rows, filterable by warehouse and/or product. Zero-quantity
// rows are kept (they carry history); callers can hide them if desired.
export async function listStockLevels(
  params: ListParams & {
    warehouseId?: string;
    productId?: string;
    /**
     * `low`: the part's TOTAL across every warehouse is under its minimum —
     * the reorder question, which is asked of the business, not of a shelf.
     * `out`: none left in THIS warehouse.
     */
    state?: "low" | "out";
  },
) {
  await enforce("stock:read");
  const where: Prisma.StockLevelWhereInput = {};
  if (params.warehouseId) where.warehouseId = params.warehouseId;
  if (params.productId) where.productId = params.productId;
  if (params.state === "out") where.quantity = { lte: 0 };
  if (params.state === "low") where.productId = { in: await productsBelowMinimum(params.warehouseId) };
  const search = searchWhere(params.q, (t) => [
    { label: contains(t) },
    { labelEn: contains(t) },
    { ref: contains(t) },
    { oemNumber: contains(t) },
    { alternativeNumber: contains(t) },
    { barcode: contains(t) },
    { carName: contains(t) },
    { manufacturer: { name: contains(t) } },
    { manufacturer: { nameEn: contains(t) } },
    { categories: { some: { category: { name: contains(t) } } } },
  ]);
  if (search) where.product = search;

  const [rows, total] = await Promise.all([
    prisma.stockLevel.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: offset(params),
      take: params.pageSize,
      include: stockLevelInclude,
    }),
    prisma.stockLevel.count({ where }),
  ]);

  return { rows, total };
}

// Header stats for a warehouse: how many distinct products are stocked (qty > 0),
// the combined quantity, and the quantity-weighted average purchase price.
//
// ALL IN DOLLARS, the measurement currency (Phase 1d). This used to sum
// `costPrice × qty` across products in different currencies and then null out
// the label when they disagreed — a number that was wrong when it had a label
// and unreadable when it didn't. Stock value is a MEASUREMENT, not a holding:
// there is exactly one honest denomination for it, and `Product.costPriceMain` is
// already in it. There is no `currency` return field; callers format against
// MEASURE_CURRENCY.
export async function getWarehouseStockSummary(warehouseId: string) {
  await enforce("stock:read");
  const [levels, belowMin, outHere, lastMovement] = await Promise.all([
    prisma.stockLevel.findMany({
      where: { warehouseId, quantity: { gt: 0 } },
      select: {
        quantity: true,
        product: { select: { costPriceMain: true } },
      },
    }),
    productsBelowMinimum(warehouseId),
    prisma.stockLevel.count({
      where: { warehouseId, quantity: { lte: 0 }, product: { status: "ACTIVE" } },
    }),
    prisma.stockMovement.findFirst({
      where: { warehouseId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        type: true,
        qtyDelta: true,
        createdAt: true,
        sourceType: true,
        sourceId: true,
        product: { select: { id: true, label: true } },
      },
    }),
  ]);

  let totalQuantity = new Prisma.Decimal(0);
  let totalCost = new Prisma.Decimal(0);
  // A part on the shelf with no cost is not worth zero; it is worth an
  // unknown amount. Counted, so the value is shown as "at least" rather than
  // as a smaller warehouse than the real one.
  let uncosted = 0;
  for (const l of levels) {
    totalQuantity = totalQuantity.plus(l.quantity);
    if (l.product.costPriceMain != null) {
      totalCost = totalCost.plus(l.product.costPriceMain.times(l.quantity));
    } else {
      uncosted += 1;
    }
  }

  const avgPurchasePrice = totalQuantity.greaterThan(0)
    ? totalCost.dividedBy(totalQuantity)
    : new Prisma.Decimal(0);

  const source = lastMovement
    ? ((await resolveMovementSources([lastMovement])).get(lastMovement.id) ?? null)
    : null;

  return {
    productCount: levels.length,
    totalQuantity,
    totalCost,
    avgPurchasePrice,
    uncosted,
    belowMin: belowMin.length,
    outHere,
    lastMovement: lastMovement
      ? {
          type: lastMovement.type,
          qtyDelta: lastMovement.qtyDelta.toString(),
          createdAt: lastMovement.createdAt,
          product: lastMovement.product,
          source,
        }
      : null,
  };
}

/**
 * Active parts held in `warehouseId` (every warehouse when omitted) whose
 * TOTAL on hand, across all warehouses, is under their minimum. The same
 * reading as the dashboard's reorder list: a minimum is set per part, not per
 * shelf.
 */
async function productsBelowMinimum(warehouseId?: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT p."id"
    FROM "Product" p
    JOIN (
      SELECT "productId", SUM("quantity") AS total
      FROM "StockLevel"
      GROUP BY "productId"
    ) t ON t."productId" = p."id"
    WHERE p."status" = 'ACTIVE'
      AND p."minStock" > 0
      AND t.total < p."minStock"
      AND (
        ${warehouseId ?? null}::text IS NULL
        OR EXISTS (
          SELECT 1 FROM "StockLevel" sl
          WHERE sl."productId" = p."id" AND sl."warehouseId" = ${warehouseId ?? null}
        )
      )
  `;
  return rows.map((r) => r.id);
}

// Total on-hand quantity of a product across every warehouse — the figure the
// global low-stock threshold (Product.minStock) is compared against.
export async function getProductTotalStock(productId: string): Promise<Prisma.Decimal> {
  await enforce("stock:read");
  const agg = await prisma.stockLevel.aggregate({
    where: { productId },
    _sum: { quantity: true },
  });
  return agg._sum.quantity ?? new Prisma.Decimal(0);
}

// Per-warehouse stock breakdown for one product, plus its total — used by the
// product detail stock section (and the hover tooltip). Zero rows are kept.
export async function getProductStockBreakdown(productId: string) {
  await enforce("stock:read");
  const levels = await prisma.stockLevel.findMany({
    where: { productId },
    orderBy: { warehouse: { name: "asc" } },
    select: {
      quantity: true,
      warehouse: { select: { id: true, ref: true, name: true } },
    },
  });
  const total = levels.reduce(
    (sum, l) => sum.plus(l.quantity),
    new Prisma.Decimal(0),
  );
  return { levels, total };
}

// --- One product's stock, warehouse by warehouse ----------------------------

const productStockInclude = {
  warehouse: { select: { id: true, ref: true, name: true, status: true } },
} satisfies Prisma.StockLevelInclude;

export type ProductStockRow = Prisma.StockLevelGetPayload<{
  include: typeof productStockInclude;
}>;

/**
 * The paged sibling of `getProductStockBreakdown` (which stays as it is — it
 * feeds the detail page's aside card and wants every row at once, unpaged).
 *
 * `totalQuantity` is summed over ALL rows, not the page. It is the only total
 * the service owes the caller: every money figure on this tab is that quantity
 * times a price that belongs to the PRODUCT, not to the row, so the page
 * computes them once against the rate it already had to resolve.
 *
 * Zero rows are kept. "None in Branch A" is an answer, and dropping it would
 * make a warehouse silently disappear from a product the day it sells out.
 */
export async function listProductStockLevels(
  params: ListParams & { productId: string },
) {
  await enforce("stock:read");
  const where: Prisma.StockLevelWhereInput = { productId: params.productId };
  const search = searchWhere(params.q, (t) => [
    { name: contains(t) },
    { nameEn: contains(t) },
    { ref: contains(t) },
  ]);
  if (search) where.warehouse = search;

  const orderBy: Prisma.StockLevelOrderByWithRelationInput =
    params.sort?.field === "warehouse"
      ? { warehouse: { name: params.sort.dir } }
      : params.sort?.field === "quantity"
        ? { quantity: params.sort.dir }
        : { warehouse: { name: "asc" } };

  const [rows, total, sum] = await Promise.all([
    prisma.stockLevel.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: productStockInclude,
    }),
    prisma.stockLevel.count({ where }),
    prisma.stockLevel.aggregate({ where, _sum: { quantity: true } }),
  ]);

  return {
    rows,
    total,
    totalQuantity: sum._sum.quantity ?? new Prisma.Decimal(0),
  };
}

// --- What a movement came from ----------------------------------------------

/** One resolved `sourceType`/`sourceId` pair: where it points and whose it was. */
export type MovementSource = {
  /** null when the source has no page to open. */
  href: string | null;
  ref: string;
  partyName: string | null;
};

/**
 * `StockMovement.sourceType`/`sourceId` are loose strings with no FK — a
 * deliberate choice (the ledger outlives the documents it cites), which leaves
 * the reader to do the join. This does it for a whole page at once: the ids are
 * grouped by kind and looked up in one query each, never per row.
 *
 * Every writer in the codebase was traced; these four kinds plus "MANUAL" are
 * the only values written. An id that resolves to nothing — a deleted document,
 * a kind some future module introduces — is simply absent from the map, and the
 * column falls back to the raw label rather than throwing.
 */
export async function resolveMovementSources(
  rows: {
    id: string;
    sourceType: string | null;
    sourceId: string | null;
  }[],
): Promise<Map<string, MovementSource>> {
  const idsOf = (type: string) => [
    ...new Set(
      rows
        .filter((r) => r.sourceType === type && r.sourceId)
        .map((r) => r.sourceId as string),
    ),
  ];

  const deliveryIds = idsOf("DELIVERY");
  const receiptIds = idsOf("RECEIPT");
  const creditNoteIds = idsOf("CREDIT_NOTE");
  const transferIds = idsOf("TRANSFER");

  const [deliveries, receipts, creditNotes, transfers] = await Promise.all([
    deliveryIds.length
      ? prisma.delivery.findMany({
          where: { id: { in: deliveryIds } },
          select: {
            id: true,
            invoice: {
              select: {
                id: true,
                ref: true,
                number: true,
                direction: true,
                customer: { select: { name: true } },
              },
            },
          },
        })
      : [],
    receiptIds.length
      ? prisma.receipt.findMany({
          where: { id: { in: receiptIds } },
          select: {
            id: true,
            ref: true,
            order: { select: { customer: { select: { name: true } } } },
          },
        })
      : [],
    creditNoteIds.length
      ? prisma.invoice.findMany({
          where: { id: { in: creditNoteIds } },
          select: {
            id: true,
            ref: true,
            number: true,
            direction: true,
            customer: { select: { name: true } },
          },
        })
      : [],
    transferIds.length
      ? prisma.stockTransfer.findMany({
          where: { id: { in: transferIds } },
          select: { id: true, ref: true },
        })
      : [],
  ]);

  // A delivery has no page of its own, so its movement points at the invoice it
  // handed over — the document that exists and that someone can act on.
  const bySource = new Map<string, MovementSource>();
  for (const d of deliveries) {
    bySource.set(`DELIVERY:${d.id}`, {
      href: invoiceHref(d.invoice.direction, d.invoice.id),
      ref: d.invoice.number ?? d.invoice.ref,
      partyName: d.invoice.customer.name,
    });
  }
  // A receipt DOES have a page, and it is the document that records the goods
  // arriving — closer to the movement than the vendor invoice would be.
  for (const r of receipts) {
    bySource.set(`RECEIPT:${r.id}`, {
      href: `/invoices/purchases/receipts/${r.id}`,
      ref: r.ref,
      partyName: r.order.customer.name,
    });
  }
  for (const n of creditNotes) {
    bySource.set(`CREDIT_NOTE:${n.id}`, {
      href: invoiceHref(n.direction, n.id),
      ref: n.number ?? n.ref,
      partyName: n.customer.name,
    });
  }
  // A transfer has no screen of its own; its paper is the document.
  for (const t of transfers) {
    bySource.set(`TRANSFER:${t.id}`, {
      href: `/products/warehouses/transfers/${t.id}/print`,
      ref: t.ref,
      partyName: null,
    });
  }

  const byMovement = new Map<string, MovementSource>();
  for (const row of rows) {
    if (!row.sourceType || !row.sourceId) continue;
    const hit = bySource.get(`${row.sourceType}:${row.sourceId}`);
    if (hit) byMovement.set(row.id, hit);
  }
  return byMovement;
}

// Product list for the receive dialog's product picker. Carries the same columns
// the products list shows (ref/name/OEM/alt/manufacturer/car/price) so the picker
// mirrors that table rather than a bare id+name dropdown.
export async function listProductOptions() {
  await enforce("stock:read");
  return prisma.product.findMany({
    where: { status: "ACTIVE" },
    orderBy: { label: "asc" },
    select: {
      id: true,
      ref: true,
      label: true,
      unit: true,
      oemNumber: true,
      alternativeNumber: true,
      carName: true,
      retailPrice: true,
      sellPrice: true,
      currency: true,
      manufacturer: { select: { name: true } },
    },
  });
}

// All active products with their per-warehouse stock, for the transfer picker.
// The client filters/searches this set; quantities are Decimals the page must
// flatten to strings before crossing to the client.
export async function listProductsWithStock() {
  await enforce("stock:transfer");
  return prisma.product.findMany({
    where: { status: "ACTIVE" },
    orderBy: { label: "asc" },
    select: {
      id: true,
      ref: true,
      label: true,
      unit: true,
      oemNumber: true,
      alternativeNumber: true,
      carName: true,
      retailPrice: true,
      sellPrice: true,
      currency: true,
      manufacturer: { select: { name: true } },
      stockLevels: { select: { warehouseId: true, quantity: true } },
    },
  });
}

const movementInclude = {
  product: { select: { id: true, ref: true, label: true } },
  warehouse: { select: { id: true, ref: true, name: true } },
  transfer: { select: { id: true, ref: true } },
} satisfies Prisma.StockMovementInclude;

export type MovementRow = Prisma.StockMovementGetPayload<{
  include: typeof movementInclude;
}>;

// The append-only audit trail, newest first, filterable by product/warehouse/type.
export async function listMovements(
  params: ListParams & {
    warehouseId?: string;
    productId?: string;
    type?: StockMovementType[];
    dateFrom?: Date;
    dateTo?: Date;
  },
) {
  await enforce("stock:read");
  const where: Prisma.StockMovementWhereInput = {};
  if (params.warehouseId) where.warehouseId = params.warehouseId;
  if (params.productId) where.productId = params.productId;
  if (params.type?.length) where.type = { in: params.type };
  if (params.dateFrom || params.dateTo) {
    where.createdAt = {
      ...(params.dateFrom && { gte: params.dateFrom }),
      ...(params.dateTo && { lte: params.dateTo }),
    };
  }
  const search = searchWhere(params.q, (t) => [
    { label: contains(t) },
    { ref: contains(t) },
    { oemNumber: contains(t) },
    { alternativeNumber: contains(t) },
    { manufacturer: { name: contains(t) } },
  ]);
  if (search) where.product = search;

  const [rows, total] = await Promise.all([
    prisma.stockMovement.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: offset(params),
      take: params.pageSize,
      include: movementInclude,
    }),
    prisma.stockMovement.count({ where }),
  ]);

  return { rows, total };
}

// --- Stock operations (writes) ----------------------------------------------

// The one place a stock count ever changes. Runs inside a caller transaction:
// upserts the running balance and writes the immutable ledger row atomically.
// Rejects any move that would drive the balance negative (business rule: you
// can't ship what you don't have). Returns the created movement.
export type MovementArgs = {
  productId: string;
  warehouseId: string;
  type: StockMovementType;
  qtyDelta: Prisma.Decimal; // signed
  unitCost?: Prisma.Decimal | null;
  unitCostMain?: Prisma.Decimal | null; // the same cost in USD; null = unknown
  sourceType?: string | null;
  sourceId?: string | null;
  transferId?: string | null;
  reasonCode?: StockAdjustReason | null;
  reason?: string | null;
  userId?: string | null;
};

export async function applyMovement(tx: Prisma.TransactionClient, args: MovementArgs) {
  const level = await tx.stockLevel.findUnique({
    where: { productId_warehouseId: { productId: args.productId, warehouseId: args.warehouseId } },
    select: { quantity: true },
  });
  const current = level?.quantity ?? new Prisma.Decimal(0);
  const qtyAfter = current.plus(args.qtyDelta);
  // Policy, not schema (spec §4.2). The column still accepts negatives —
  // corrections must always be writable — but by default a movement that would
  // drive stock below zero is refused. An owner who sells before the paperwork
  // catches up turns `allowNegativeStock` on in /settings/preferences.
  if (qtyAfter.lessThan(0)) {
    const settings = await getSettings();
    if (!settings.allowNegativeStock) throw new StockError("INSUFFICIENT_STOCK");
  }

  await tx.stockLevel.upsert({
    where: { productId_warehouseId: { productId: args.productId, warehouseId: args.warehouseId } },
    create: { productId: args.productId, warehouseId: args.warehouseId, quantity: qtyAfter },
    update: { quantity: qtyAfter },
  });

  return tx.stockMovement.create({
    data: {
      productId: args.productId,
      warehouseId: args.warehouseId,
      type: args.type,
      qtyDelta: args.qtyDelta,
      qtyAfter,
      unitCost: args.unitCost ?? null,
      unitCostMain: args.unitCostMain ?? null,
      sourceType: args.sourceType ?? null,
      sourceId: args.sourceId ?? null,
      transferId: args.transferId ?? null,
      reasonCode: args.reasonCode ?? null,
      reason: args.reason ?? null,
      userId: args.userId ?? null,
    },
  });
}

// Receive stock into a warehouse from a vendor (PURCHASE_IN) or as an opening
// balance (INITIAL). `unitCost` is captured on the movement for later valuation.
export async function receiveStock(input: ReceiveStockInput) {
  await enforce("stock:adjust");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    // The cost is typed in the main currency and kept as typed; the dinar figure
    // is derived at the cash rate now. It is recorded on the movement only: a hand
    // entry never moves Product.costPriceMain (that is receiving's job).
    const unitCostMain = input.unitCost != null ? new Prisma.Decimal(input.unitCost).toDecimalPlaces(6) : null;
    const rate = unitCostMain ? ((await rateRowOn(MEASURE_CURRENCY, new Date(), tx))?.rate ?? null) : null;
    const unitCost = unitCostMain && rate ? toBase(unitCostMain, rate) : null;
    const movement = await applyMovement(tx, {
      productId: input.productId,
      warehouseId: input.warehouseId,
      type: input.initial ? "INITIAL" : "PURCHASE_IN",
      qtyDelta: new Prisma.Decimal(input.quantity),
      unitCost,
      unitCostMain,
      sourceType: "MANUAL",
      reason: input.reason ?? null,
      userId: user?.id ?? null,
    });
    await postSource(tx, "STOCK_MOVEMENT", movement.id, { createdById: user?.id ?? null });
    return movement;
  });
}

// Manual correction — damage, loss, a recount. The one write in the module that
// has NO document behind it, which is why it is the one write with its own
// permission (`stock:adjust-count`, split from receiving) and its own mandatory
// explanation: a reason code that can be counted and a note that can be read.
//
// The signed delta is composed HERE, from a positive amount and a stated
// direction, so no caller can express "minus three" by accident. A decrease
// larger than the on-hand quantity is still rejected by applyMovement.
export async function adjustStock(input: AdjustStockInput) {
  await enforce("stock:adjust-count");
  const user = await getCurrentUser();
  const amount = new Prisma.Decimal(input.quantity);
  const qtyDelta = input.direction === "DECREASE" ? amount.negated() : amount;
  return prisma.$transaction(async (tx) => {
    // The books value a correction at the product's cost; applyMovement only
    // stores it, it never moves costPriceMain.
    const product = await tx.product.findUnique({
      where: { id: input.productId },
      select: { costPriceMain: true },
    });
    const movement = await applyMovement(tx, {
      productId: input.productId,
      warehouseId: input.warehouseId,
      type: "ADJUSTMENT",
      qtyDelta,
      unitCostMain: product?.costPriceMain ?? null,
      sourceType: "MANUAL",
      reasonCode: input.reasonCode,
      reason: input.reason,
      userId: user?.id ?? null,
    });
    await postSource(tx, "STOCK_MOVEMENT", movement.id, { createdById: user?.id ?? null });
    return movement;
  });
}

// Move one-or-more products from one warehouse to another. Writes the transfer
// header, its lines, and an OUT+IN movement pair per line — all atomically, so
// a shortfall on any line rolls the whole transfer back.
export async function createTransfer(input: TransferInput) {
  await enforce("stock:transfer");
  if (input.fromWarehouseId === input.toWarehouseId) {
    throw new StockError("SAME_WAREHOUSE");
  }
  const user = await getCurrentUser();

  return prisma.$transaction(async (tx) => {
    const ref = input.ref?.trim() ? input.ref.trim() : await nextRef(tx, "stock-transfer");
    const transfer = await tx.stockTransfer.create({
      data: {
        ref,
        fromWarehouseId: input.fromWarehouseId,
        toWarehouseId: input.toWarehouseId,
        note: input.note ?? null,
        userId: user?.id ?? null,
        lines: {
          create: input.lines.map((line) => ({
            productId: line.productId,
            quantity: new Prisma.Decimal(line.quantity),
          })),
        },
      },
    });

    for (const line of input.lines) {
      const qty = new Prisma.Decimal(line.quantity);
      // OUT of source first, so an insufficient balance aborts before the IN.
      await applyMovement(tx, {
        productId: line.productId,
        warehouseId: input.fromWarehouseId,
        type: "TRANSFER_OUT",
        qtyDelta: qty.negated(),
        sourceType: "TRANSFER",
        sourceId: transfer.id,
        transferId: transfer.id,
        userId: user?.id ?? null,
      });
      await applyMovement(tx, {
        productId: line.productId,
        warehouseId: input.toWarehouseId,
        type: "TRANSFER_IN",
        qtyDelta: qty,
        sourceType: "TRANSFER",
        sourceId: transfer.id,
        transferId: transfer.id,
        userId: user?.id ?? null,
      });
    }

    return transfer;
  });
}

// ---------------------------------------------------------------------------
// Dashboard: low-stock alert. A product is low when its total on-hand across
// all warehouses is at or below its global minStock threshold. The comparison
// can't be a single SQL predicate (aggregate vs. column), so we pull the
// thresholded products, sum their levels in one grouped query, and compare in
// memory — cheap because only products that set a threshold are considered.
// ---------------------------------------------------------------------------
export async function listLowStockProducts(take = 8) {
  await enforce("stock:read");
  const products = await prisma.product.findMany({
    where: { status: "ACTIVE", minStock: { gt: 0 } },
    select: {
      id: true,
      ref: true,
      label: true,
      labelEn: true,
      minStock: true,
      // Carried for the printed reorder report, which is taken to a supplier
      // meeting: "the Bosch one, OEM 0986452041" is how a part is actually
      // ordered, and a sheet with only an internal ref on it cannot be used to
      // order anything without going back to a screen.
      alternativeNumber: true,
      oemNumber: true,
      manufacturer: { select: { name: true, nameEn: true } },
    },
  });
  if (products.length === 0) return { items: [], count: 0 };

  const sums = await prisma.stockLevel.groupBy({
    by: ["productId"],
    where: { productId: { in: products.map((p) => p.id) } },
    _sum: { quantity: true },
  });
  const onHand = new Map(
    sums.map((s) => [s.productId, s._sum.quantity ?? new Prisma.Decimal(0)]),
  );

  const low = products
    .map((p) => ({
      id: p.id,
      ref: p.ref,
      label: p.label,
      labelEn: p.labelEn,
      alternativeNumber: p.alternativeNumber,
      oemNumber: p.oemNumber,
      manufacturer: p.manufacturer?.name ?? null,
      manufacturerEn: p.manufacturer?.nameEn ?? null,
      minStock: p.minStock!, // guaranteed non-null by the `gt: 0` filter
      onHand: onHand.get(p.id) ?? new Prisma.Decimal(0),
    }))
    .filter((p) => p.onHand.lte(p.minStock))
    // Most-depleted first: smallest on-hand / threshold ratio.
    .sort((a, b) =>
      a.onHand.div(a.minStock).comparedTo(b.onHand.div(b.minStock)),
    );

  return { items: low.slice(0, take), count: low.length };
}

// ---------------------------------------------------------------------------
// Printable stock reports (spec §6.4 items 7 and 8).
//
// Both are LISTS, not documents about one record, which is why neither takes an
// id. They are also the two reports people ask for on paper specifically: a
// count sheet is carried around a warehouse with a pen, and a reorder report is
// what somebody takes to a supplier meeting.
// ---------------------------------------------------------------------------

/**
 * The identifying numbers a part is known by OUTSIDE this system — what is
 * stamped on the box on the shelf and what a supplier quotes against. Both
 * printed reports carry them: the internal ref is the only thing the catalogue
 * agrees on, and it is the one number nobody in the warehouse or at the vendor
 * recognises.
 */
type PrintableProductIds = {
  alternativeNumber: string | null;
  oemNumber: string | null;
  manufacturer: string | null;
  manufacturerEn: string | null;
};

export type PrintableCountSheet = {
  warehouse: { ref: string; name: string } | null;
  generatedAt: Date;
  rows: ({
    id: string;
    ref: string;
    label: string;
    unit: string | null;
    onHand: string;
  } & PrintableProductIds)[];
};

/**
 * The physical count sheet (كشف جرد). Every product held in a warehouse, in
 * catalogue-reference order, with a blank column the counter writes in.
 *
 * `showOnHand` is off by default and that is the whole design of this document:
 * a sheet that prints the system quantity next to the blank box is a sheet
 * people tick rather than count. The system figure is available for a
 * reconciliation pass, but it is an explicit choice at print time.
 *
 * Ordered by product ref rather than by value or movement, because the person
 * holding it is walking shelves.
 */
export async function getCountSheetForPrint(warehouseId?: string) {
  await enforce("stock:read");
  const [levels, warehouse, org] = await Promise.all([
    prisma.stockLevel.findMany({
      where: {
        ...(warehouseId ? { warehouseId } : {}),
        // A zero row is still a shelf that has to be looked at — a count that
        // skips the empty bins never discovers the stock nobody booked in.
        product: { status: "ACTIVE" },
      },
      select: {
        id: true,
        quantity: true,
        product: {
          select: {
            ref: true,
            label: true,
            unit: true,
            alternativeNumber: true,
            oemNumber: true,
            manufacturer: { select: { name: true, nameEn: true } },
          },
        },
      },
    }),
    warehouseId
      ? prisma.warehouse.findUnique({
          where: { id: warehouseId },
          select: { ref: true, name: true },
        })
      : null,
    prisma.organization.findUnique({ where: { id: "org" } }),
  ]);

  const doc: PrintableCountSheet = {
    warehouse,
    generatedAt: new Date(),
    rows: levels
      .map((l) => ({
        id: l.id,
        ref: l.product.ref,
        label: l.product.label,
        unit: l.product.unit,
        alternativeNumber: l.product.alternativeNumber,
        oemNumber: l.product.oemNumber,
        manufacturer: l.product.manufacturer?.name ?? null,
        manufacturerEn: l.product.manufacturer?.nameEn ?? null,
        onHand: l.quantity.toString(),
      }))
      .sort((a, b) => a.ref.localeCompare(b.ref)),
  };
  return { doc, org };
}

export type PrintableTransferWarehouse = {
  id: string;
  ref: string;
  name: string;
  nameEn: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
};

export type PrintableTransfer = {
  ref: string;
  date: Date;
  note: string | null;
  from: PrintableTransferWarehouse;
  to: PrintableTransferWarehouse;
  /** Who made the transfer, when the user still exists. */
  by: string | null;
  lines: ({
    id: string;
    ref: string;
    label: string;
    quantity: string;
  } & PrintableProductIds)[];
};

const transferWarehouseSelect = {
  id: true,
  ref: true,
  name: true,
  nameEn: true,
  addressLine1: true,
  addressLine2: true,
  city: true,
  state: true,
  country: true,
} as const;

/**
 * The stock transfer note (إذن تحويل مخزني, #17): the paper that travels with
 * the goods from one of our warehouses to another and comes back signed.
 */
export async function getTransferForPrint(id: string) {
  await enforce("stock:read");
  const [transfer, org] = await Promise.all([
    prisma.stockTransfer.findUnique({
      where: { id },
      select: {
        ref: true,
        note: true,
        userId: true,
        createdAt: true,
        fromWarehouse: { select: transferWarehouseSelect },
        toWarehouse: { select: transferWarehouseSelect },
        lines: {
          orderBy: { id: "asc" },
          select: {
            id: true,
            quantity: true,
            product: {
              select: {
                ref: true,
                label: true,
                alternativeNumber: true,
                oemNumber: true,
                manufacturer: { select: { name: true, nameEn: true } },
              },
            },
          },
        },
      },
    }),
    prisma.organization.findUnique({ where: { id: "org" } }),
  ]);
  if (!transfer) return null;
  const user = transfer.userId
    ? await prisma.user.findUnique({ where: { id: transfer.userId }, select: { name: true } })
    : null;

  const doc: PrintableTransfer = {
    ref: transfer.ref,
    date: transfer.createdAt,
    note: transfer.note,
    from: transfer.fromWarehouse,
    to: transfer.toWarehouse,
    by: user?.name ?? null,
    lines: transfer.lines.map((l) => ({
      id: l.id,
      ref: l.product.ref,
      label: l.product.label,
      quantity: l.quantity.toString(),
      alternativeNumber: l.product.alternativeNumber,
      oemNumber: l.product.oemNumber,
      manufacturer: l.product.manufacturer?.name ?? null,
      manufacturerEn: l.product.manufacturer?.nameEn ?? null,
    })),
  };
  return { doc, org };
}

export type PrintableReorderReport = {
  generatedAt: Date;
  rows: ({
    id: string;
    ref: string;
    label: string;
    minStock: string;
    onHand: string;
    /** minStock − onHand, floored at zero: what to order to get back to the line. */
    shortfall: string;
  } & PrintableProductIds)[];
};

/**
 * The reorder report — the dashboard's low-stock widget as paper, unpaginated
 * and complete rather than the widget's top eight.
 *
 * Reuses `listLowStockProducts` rather than re-querying: the definition of
 * "low" (total on hand across ALL warehouses, against the product's global
 * threshold) is a business rule with exactly one implementation, and a second
 * one here would eventually disagree with the dashboard about which products
 * are on the list.
 */
export async function getReorderReportForPrint() {
  await enforce("stock:read");
  const [low, org] = await Promise.all([
    // `count` is the honest total; the widget's default `take` would truncate
    // the paper copy silently.
    listLowStockProducts(Number.MAX_SAFE_INTEGER),
    prisma.organization.findUnique({ where: { id: "org" } }),
  ]);

  const doc: PrintableReorderReport = {
    generatedAt: new Date(),
    rows: low.items.map((p) => ({
      id: p.id,
      ref: p.ref,
      label: p.label,
      alternativeNumber: p.alternativeNumber,
      oemNumber: p.oemNumber,
      manufacturer: p.manufacturer,
      manufacturerEn: p.manufacturerEn,
      minStock: p.minStock.toString(),
      onHand: p.onHand.toString(),
      shortfall: Prisma.Decimal.max(p.minStock.minus(p.onHand), new Prisma.Decimal(0)).toString(),
    })),
  };
  return { doc, org };
}
