import "server-only";
import {
  listWarehouses,
  getWarehouse,
  listWarehouseOptions,
  listStockLevels,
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
} from "./service";
import type { ListParams } from "@/lib/list-params";
import type { StockMovementType } from "@/lib/generated/prisma/client";

// Read functions for Server Components. Thin wrappers over the service so pages
// never touch the data layer directly (architecture §3).

export function getWarehouses(params: ListWarehousesParams) {
  return listWarehouses(params);
}

export function getWarehouseById(id: string) {
  return getWarehouse(id);
}

export function getWarehouseOptions() {
  return listWarehouseOptions();
}

export function getStockLevels(
  params: ListParams & { warehouseId?: string; productId?: string },
) {
  return listStockLevels(params);
}

export function getWarehouseSummary(warehouseId: string) {
  return getWarehouseStockSummary(warehouseId);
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

/** The low-stock / reorder report, complete rather than the dashboard's top N. */
export function getPrintableReorderReport() {
  return getReorderReportForPrint();
}
