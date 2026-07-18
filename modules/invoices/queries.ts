import "server-only";
import {
  listOrders,
  getOrder,
  listInvoices,
  getInvoice,
  listCustomerOptions,
  searchSellableProducts,
  getLastOrderForCustomer,
  listUnpaidInvoices,
  listWarehouseStockForProducts,
  listPaymentAccounts,
  listVendorOptions,
  searchPurchasableProducts,
  listUnpaidVendorInvoices,
} from "./service";
import type { ListParams } from "@/lib/list-params";
import type { OrderStatus, InvoiceStatus, Currency } from "@/lib/generated/prisma/client";

// Read functions for Server Components — thin wrappers over the service so pages
// never touch the data layer directly (architecture §3).

export function getOrders(params: ListParams & { status?: OrderStatus }) {
  return listOrders(params);
}

export function getOrderById(id: string) {
  return getOrder(id);
}

export function getInvoices(params: ListParams & { status?: InvoiceStatus }) {
  return listInvoices(params);
}

export function getInvoiceById(id: string) {
  return getInvoice(id);
}

export function getCustomerOptions() {
  return listCustomerOptions();
}

export function getSellableProductPage(params: { q?: string; page: number; pageSize?: number }) {
  return searchSellableProducts(params);
}

export function getLastOrder(customerId: string) {
  return getLastOrderForCustomer(customerId);
}

export function getUnpaidInvoices(customerId: string) {
  return listUnpaidInvoices(customerId);
}

export function getWarehouseStockForProducts(productIds: string[]) {
  return listWarehouseStockForProducts(productIds);
}

export function getPaymentAccounts(currency: Currency) {
  return listPaymentAccounts(currency);
}

// --- Vendor / purchase side -------------------------------------------------

export function getPurchaseOrders(params: ListParams & { status?: OrderStatus }) {
  return listOrders({ ...params, direction: "PURCHASE" });
}

export function getVendorInvoices(params: ListParams & { status?: InvoiceStatus }) {
  return listInvoices({ ...params, direction: "PURCHASE" });
}

export function getVendorOptions() {
  return listVendorOptions();
}

export function getPurchasableProductPage(params: { q?: string; page: number; pageSize?: number }) {
  return searchPurchasableProducts(params);
}

export function getUnpaidVendorInvoices(vendorId: string) {
  return listUnpaidVendorInvoices(vendorId);
}
