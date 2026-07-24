import "server-only";
import {
  listProducts,
  getProduct,
  getProductStats,
  listCategoryTree,
  listCategories,
  listCategoryOptions,
  listManufacturers,
  listManufacturerOptions,
  type ListProductsParams,
} from "./service";
import type { ListParams } from "@/lib/list-params";

// Read functions for Server Components. Thin wrappers over the service so pages
// never touch the data layer directly (architecture §3).

export function getProducts(params: ListProductsParams) {
  return listProducts(params);
}

export function getProductById(id: string) {
  return getProduct(id);
}

export function getProductSummary() {
  return getProductStats();
}

export function getCategoryTree() {
  return listCategoryTree();
}

export function getCategories(params: ListParams) {
  return listCategories(params);
}

export function getCategoryOptions() {
  return listCategoryOptions();
}

export function getManufacturers(params: ListParams) {
  return listManufacturers(params);
}

export function getManufacturerOptions() {
  return listManufacturerOptions();
}
