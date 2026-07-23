import "server-only";
import {
  listOrders,
  getOrder,
  listInvoices,
  getInvoice,
  getPurchaseInvoiceDetail,
  listCustomerOptions,
  searchSellableProducts,
  getLastOrderForCustomer,
  listUnpaidInvoices,
  listWarehouseStockForProducts,
  listPaymentAccounts,
  listVendorOptions,
  searchPurchasableProducts,
  listUnpaidVendorInvoices,
  getOrderReceivables,
  getInvoiceForPrint,
  listReceipts,
  getReceipt,
  getDeliveryForPrint,
  getReceiptForPrint,
  listAllPaymentAccounts,
  listOpenInvoices,
  getInvoiceCreditables,
  getCreditNoteRefundable,
  getLandedCosts,
  getLandedCost,
  listCostCategoryOptions,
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

export function getPurchaseInvoiceById(id: string) {
  return getPurchaseInvoiceDetail(id);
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

// Invoice + counterparty address + company profile, for the printable document.
export function getPrintableInvoice(id: string) {
  return getInvoiceForPrint(id);
}

// Per-product ordered / received / outstanding for a purchase order.
export function getReceivables(orderId: string) {
  return getOrderReceivables(orderId);
}

// --- Stock documents (goods receipts, delivery notes) -----------------------

export function getGoodsReceipts(params: ListParams) {
  return listReceipts(params);
}

export function getGoodsReceiptById(id: string) {
  return getReceipt(id);
}

export function getPrintableDelivery(id: string) {
  return getDeliveryForPrint(id);
}

export function getPrintableReceipt(id: string) {
  return getReceiptForPrint(id);
}

// --- Credit notes -----------------------------------------------------------

// Per-line invoiced / credited / still-creditable for the credit-note builder.
export function getCreditables(invoiceId: string) {
  return getInvoiceCreditables(invoiceId);
}

// How much cash can still be refunded on a credit note (customer credit still
// owed, capped by the note's unrefunded total). "0" when nothing is refundable.
export function getRefundableForCreditNote(id: string) {
  return getCreditNoteRefundable(id);
}

// --- Draft editing ----------------------------------------------------------

// The exact products already sitting on a draft, so the edit screens can render
// those lines whether or not the product would still turn up in a search.
export function getProductsByIds(ids: string[], direction: "SALE" | "PURCHASE") {
  if (ids.length === 0) return Promise.resolve({ rows: [], total: 0 });
  const search = direction === "SALE" ? searchSellableProducts : searchPurchasableProducts;
  return search({ page: 1, ids });
}

// --- Landed costs (تكاليف الاستيراد) -----------------------------------------

// Every landed-cost document on a vendor invoice, plus the multiplier they add
// up to and whether the goods have landed (which freezes them).
export function getInvoiceLandedCosts(invoiceId: string) {
  return getLandedCosts(invoiceId);
}

export function getLandedCostById(id: string) {
  return getLandedCost(id);
}

// Shared ExpenseCategory options for the cost-row dropdown.
export function getCostCategories() {
  return listCostCategoryOptions();
}

// --- Multi-invoice payment --------------------------------------------------

export function getAllPaymentAccounts() {
  return listAllPaymentAccounts();
}

export function getOpenInvoices(partyId: string, direction: "SALE" | "PURCHASE") {
  return listOpenInvoices(partyId, direction);
}
