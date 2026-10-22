import "server-only";
import {
  listWarehouses,
  getWarehouse,
  listWarehouseOptions,
  listStockLevels,
  listProductStockLevels,
  resolveMovementSources,
  getWarehouseStockSummary,
  getProductStockBreakdown,
  getProductTotalStock,
  listProductOptions,
  listProductsWithStock,
  listMovements,
  type ListWarehousesParams,
  listLowStockProducts,
  getCountSheetForPrint,
  getReorderReportForPrint,
  getTransferForPrint,
  getWarehouseFigures,
} from "./service";
import { getProductPulse } from "./product-pulse";
import type { ListParams } from "@/lib/list-params";
import type { StockMovementType } from "@/lib/generated/prisma/client";

// Read functions for Server Components. Thin wrappers over the service so pages
// never touch the data layer directly (architecture §3).

export function getWarehouses(params: ListWarehousesParams) {
  return listWarehouses(params);
}

/** Stock value and below-minimum count for a page of warehouses. */
export function getWarehouseListFigures(warehouseIds: string[]) {
  return getWarehouseFigures(warehouseIds);
}

export function getWarehouseById(id: string) {
  return getWarehouse(id);
}

export function getWarehouseOptions() {
  return listWarehouseOptions();
}

export function getStockLevels(
  params: ListParams & { warehouseId?: string; productId?: string; state?: "low" | "out" },
) {
  return listStockLevels(params);
}

// One product's stock, warehouse by warehouse — the product detail page's
// Warehouses tab. Paged sibling of getProductStock (which stays unpaged for the
// aside card on the Details tab).
export function getProductStockLevels(params: ListParams & { productId: string }) {
  return listProductStockLevels(params);
}

// Where a page of movements came from, resolved in one batch — see the note on
// resolveMovementSources for why this is not a join.
export function getMovementSources(
  rows: { id: string; sourceType: string | null; sourceId: string | null }[],
) {
  return resolveMovementSources(rows);
}

export function getWarehouseSummary(warehouseId: string) {
  return getWarehouseStockSummary(warehouseId);
}

/** The product page's Overview: units sold per month, lately, and the last few movements. */
export function getProductMovementPulse(productId: string) {
  return getProductPulse(productId);
}

export function getProductStock(productId: string) {
  return getProductStockBreakdown(productId);
}

export function getProductStockTotal(productId: string) {
  return getProductTotalStock(productId);
}

export function getProductOptions() {
  return listProductOptions();
}

export function getProductsForTransfer() {
  return listProductsWithStock();
}

export function getMovements(
  params: ListParams & {
    warehouseId?: string;
    productId?: string;
    type?: StockMovementType[];
    dateFrom?: Date;
    dateTo?: Date;
  },
) {
  return listMovements(params);
}

// Dashboard: products at or below their low-stock threshold.
export function getLowStockProducts(take?: number) {
  return listLowStockProducts(take);
}

/** The physical count sheet (كشف جرد) — blank quantity column, per warehouse. */
export function getPrintableCountSheet(warehouseId?: string) {
  return getCountSheetForPrint(warehouseId);
}

/** One stock transfer as its printed note. */
export function getPrintableTransfer(id: string) {
  return getTransferForPrint(id);
}

/** The low-stock / reorder report, complete rather than the dashboard's top N. */
export function getPrintableReorderReport() {
  return getReorderReportForPrint();
}
