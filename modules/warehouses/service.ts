import "server-only";
import { Prisma, type StockMovementType } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { enforce } from "@/lib/rbac/enforce";
import { getCurrentUser } from "@/lib/rbac/session";
import { getSettings } from "@/modules/settings/service";
import { nextRef, peekRef } from "@/lib/sequence";
import type {
  WarehouseInput,
  ReceiveStockInput,
  AdjustStockInput,
  TransferInput,
} from "./schema";
import { contains, searchWhere } from "@/lib/search";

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
  params: ListParams & { warehouseId?: string; productId?: string },
) {
  await enforce("stock:read");
  const where: Prisma.StockLevelWhereInput = {};
  if (params.warehouseId) where.warehouseId = params.warehouseId;
  if (params.productId) where.productId = params.productId;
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
// ALL IN BASE CURRENCY (Phase 3.5). This used to sum `costPrice × qty` across
// products in different currencies and then null out the label when they
// disagreed — a number that was wrong when it had a label and unreadable when
// it didn't. Stock value is a MEASUREMENT, not a holding: there is exactly one
// honest denomination for it, and `Product.costPriceBase` is already in it. The
// `currency` return field is gone; callers format against the base currency.
export async function getWarehouseStockSummary(warehouseId: string) {
  await enforce("stock:read");
  const levels = await prisma.stockLevel.findMany({
    where: { warehouseId, quantity: { gt: 0 } },
    select: {
      quantity: true,
      product: { select: { costPriceBase: true } },
    },
  });

  let totalQuantity = new Prisma.Decimal(0);
  let totalCost = new Prisma.Decimal(0);
  for (const l of levels) {
    totalQuantity = totalQuantity.plus(l.quantity);
    if (l.product.costPriceBase != null) {
      totalCost = totalCost.plus(l.product.costPriceBase.times(l.quantity));
    }
  }

  const avgPurchasePrice = totalQuantity.greaterThan(0)
    ? totalCost.dividedBy(totalQuantity)
    : new Prisma.Decimal(0);

  return {
    productCount: levels.length,
    totalQuantity,
    totalCost,
    avgPurchasePrice,
  };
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
  sourceType?: string | null;
  sourceId?: string | null;
  transferId?: string | null;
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
      sourceType: args.sourceType ?? null,
      sourceId: args.sourceId ?? null,
      transferId: args.transferId ?? null,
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
  return prisma.$transaction((tx) =>
    applyMovement(tx, {
      productId: input.productId,
      warehouseId: input.warehouseId,
      type: input.initial ? "INITIAL" : "PURCHASE_IN",
      qtyDelta: new Prisma.Decimal(input.quantity),
      unitCost: input.unitCost != null ? new Prisma.Decimal(input.unitCost) : null,
      sourceType: "MANUAL",
      reason: input.reason ?? null,
      userId: user?.id ?? null,
    }),
  );
}

// Manual correction — a signed delta (damage, loss, recount). A negative delta
// larger than the on-hand quantity is rejected by applyMovement.
export async function adjustStock(input: AdjustStockInput) {
  await enforce("stock:adjust");
  const user = await getCurrentUser();
  return prisma.$transaction((tx) =>
    applyMovement(tx, {
      productId: input.productId,
      warehouseId: input.warehouseId,
      type: "ADJUSTMENT",
      qtyDelta: new Prisma.Decimal(input.quantity),
      sourceType: "MANUAL",
      reason: input.reason ?? null,
      userId: user?.id ?? null,
    }),
  );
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
