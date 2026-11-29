import "server-only";
import type { ReturnMoneyStatus } from "./credit-note-status";
import {
  countInvoiceViews,
  countOrderViews,
  countPurchaseOrderViews,
  type InvoiceView,
  type OrderView,
  type PurchaseOrderView,
  listOrders,
  getOrder,
  listInvoices,
  getInvoice,
  getInvoiceDetail,
  listCustomerOptions,
  searchSellableProducts,
  getLastOrderForCustomer,
  listUnpaidInvoices,
  listOpenOrders,
  listPartyDocuments,
  getLastPartyInvoiceDate,
  getLastProductPurchase,
  listWarehouseStockForProducts,
  listPaymentAccounts,
  listDailyRates,
  listDailyBankRate,
  listLandedCosts,
  listLandedCostVendorOptions,
  listVendorOptions,
  searchPurchasableProducts,
  listUnpaidVendorInvoices,
  getOrderReceivables,
  getInvoiceForPrint,
  listReceipts,
  getReceipt,
  getOrderForPrint,
  getDeliveryForPrint,
  getReceiptForPrint,
  listAllPaymentAccounts,
  listOpenInvoices,
  getInvoiceCreditables,
  getReturnContext,
  getCreditNoteRefundable,
  getCreditNoteRefundFloor,
  listCreditNoteRefunds,
  getLandedCosts,
  getLandedCost,
  listCostCategoryOptions,
  getOpenInvoiceSummary,
  getOpenOrderSummary,
  listOverdueInvoices,
  listRecentInvoices,
  listProductInvoiceLines,
} from "./service";
import { getPartyHistory, getSalesPulse } from "./sales-pulse";
import type { ListParams } from "@/lib/list-params";
import type {
  OrderStatus,
  InvoiceStatus,
  InvoiceDirection,
  InvoiceType,
  ReceiptStatus,
  Currency,
} from "@/lib/generated/prisma/client";

// Read functions for Server Components — thin wrappers over the service so pages
// never touch the data layer directly (architecture §3).

export function getOrders(
  params: ListParams & {
    status?: OrderStatus[];
    dateFrom?: Date;
    dateTo?: Date;
    customerId?: string;
    view?: OrderView;
  },
) {
  return listOrders(params);
}

/** Counts beside the orders list's chips. */
export function getOrderViewCounts(params: { customerId?: string } = {}) {
  return countOrderViews(params);
}

export function getOrderById(id: string) {
  return getOrder(id);
}

export function getInvoices(
  params: Omit<Parameters<typeof listInvoices>[0], "type" | "direction">,
) {
  return listInvoices({ ...params, type: "INVOICE" });
}

/** Counts beside the invoice list's chips. */
export function getInvoiceViewCounts(params: { customerId?: string } = {}) {
  return countInvoiceViews({ ...params, type: "INVOICE" });
}

// Customer credit notes (إشعارات دائنة) — the same table, scoped to reversals so
// they read on their own page instead of muddling the invoice register.
export function getCreditNotes(
  params: ListParams & {
    status?: InvoiceStatus[];
    returnStatus?: ReturnMoneyStatus[];
    dateFrom?: Date;
    dateTo?: Date;
    customerId?: string;
  },
) {
  return listInvoices({ ...params, type: "CREDIT_NOTE" });
}

export function getInvoiceById(id: string) {
  return getInvoice(id);
}

// Every invoice line one product has appeared on — the product detail page's
// Invoices tab. Unscoped by direction, type or status on purpose: the tab is
// that product's whole trading history, sales and purchases together.
export function getProductInvoiceLines(
  params: ListParams & {
    productId: string;
    direction?: InvoiceDirection;
    status?: InvoiceStatus[];
    type?: InvoiceType;
    dateFrom?: Date;
    dateTo?: Date;
  },
) {
  return listProductInvoiceLines(params);
}

/** The product page's "last bought" tile. */
export function getProductLastPurchase(productId: string) {
  return getLastProductPurchase(productId);
}

// Detail read that stitches each line's product identity on (ref/alt/OEM/…), so
// both the sale and purchase detail pages can show a Ref column.
export function getInvoiceDetailById(id: string) {
  return getInvoiceDetail(id);
}

export function getPurchaseInvoiceById(id: string) {
  return getInvoiceDetail(id);
}

// Pure, ungated: the money a document's whole-document discount took off. Both
// detail pages read it so the discount row can never disagree with `subtotal`.
export { docDiscountAmountOf } from "./service";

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

/** Today's rate per currency, for prefilling a document's rate field. */
export function getDailyRates() {
  return listDailyRates();
}

/** Today's USD bank rate, for a transfer on the payment forms. */
export function getDailyBankRate() {
  return listDailyBankRate();
}

// --- Landed costs: the front door (spec §3.5.8) ------------------------------

export function getLandedCostList(
  params: Parameters<typeof listLandedCosts>[0],
) {
  return listLandedCosts(params);
}

export function getLandedCostVendors() {
  return listLandedCostVendorOptions();
}

// --- Vendor / purchase side -------------------------------------------------

export function getPurchaseOrders(
  params: ListParams & {
    status?: OrderStatus[];
    dateFrom?: Date;
    dateTo?: Date;
    customerId?: string;
    purchaseView?: PurchaseOrderView;
  },
) {
  return listOrders({ ...params, direction: "PURCHASE" });
}

/** Counts beside the purchase order list's chips. */
export function getPurchaseOrderViewCounts(params: { customerId?: string } = {}) {
  return countPurchaseOrderViews(params);
}

export function getVendorInvoices(
  params: ListParams & {
    status?: InvoiceStatus[];
    dateFrom?: Date;
    dateTo?: Date;
    customerId?: string;
    view?: InvoiceView;
  },
) {
  return listInvoices({ ...params, direction: "PURCHASE", type: "INVOICE" });
}

/** Counts beside the vendor invoice list's chips. */
export function getVendorInvoiceViewCounts(params: { customerId?: string } = {}) {
  return countInvoiceViews({ ...params, direction: "PURCHASE", type: "INVOICE" });
}

// Vendor credit notes (إشعارات دائنة من الموردين) — the purchase-side reversals.
export function getVendorCreditNotes(
  params: ListParams & {
    status?: InvoiceStatus[];
    returnStatus?: ReturnMoneyStatus[];
    dateFrom?: Date;
    dateTo?: Date;
    customerId?: string;
  },
) {
  return listInvoices({ ...params, direction: "PURCHASE", type: "CREDIT_NOTE" });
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

export function getGoodsReceipts(
  params: ListParams & { status?: ReceiptStatus[]; dateFrom?: Date; dateTo?: Date; customerId?: string },
) {
  return listReceipts(params);
}

export function getGoodsReceiptById(id: string) {
  return getReceipt(id);
}

// Order + vendor address + company profile, with every total computed, for the
// printable purchase order.
export function getPrintableOrder(id: string) {
  return getOrderForPrint(id);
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

// What the party owes and where each line's goods moved — the return screen's
// money section and warehouse defaults.
export function getReturnContextFor(invoiceId: string) {
  return getReturnContext(invoiceId);
}

// How much cash can still be refunded on a return (the credit it opened, less
// what went back already, capped by the open credit). "0" when nothing is.
export function getRefundableForCreditNote(id: string) {
  return getCreditNoteRefundable(id);
}

// The earliest day a refund on this note may be dated — the note's own date, or
// a later payment on the invoice it credits. Feeds the date picker's `min`.
export function getRefundFloorForCreditNote(id: string) {
  return getCreditNoteRefundFloor(id);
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

/** The refunds handed back against a credit note, for its settlement tab. */
export function getCreditNoteRefunds(noteId: string) {
  return listCreditNoteRefunds(noteId);
}

// --- Multi-invoice payment --------------------------------------------------

export function getAllPaymentAccounts() {
  return listAllPaymentAccounts();
}

export function getOpenInvoices(partyId: string, direction: "SALE" | "PURCHASE") {
  return listOpenInvoices(partyId, direction);
}

// Dashboard aggregates.
export function getOpenInvoicesSummary() {
  return getOpenInvoiceSummary();
}

export function getRecentInvoices(take?: number) {
  return listRecentInvoices(take);
}

/** Dashboard: whose door to knock on today, oldest debt first. */
export function getOverdueInvoices(direction?: "SALE" | "PURCHASE", take?: number) {
  return listOverdueInvoices(direction, take);
}

/** Dashboard: orders committed but not yet delivered or received. */
export function getOpenOrders() {
  return getOpenOrderSummary();
}

/** Dashboard: the open orders themselves, oldest first. */
export function getOpenOrderList(take?: number) {
  return listOpenOrders(take);
}

/** Dashboard: sales and margin this month, vs the same days last month, and 12 months of trend. */
export function getDashboardSales() {
  return getSalesPulse();
}

// --- Party page ---------------------------------------------------------------

/** A party's latest invoices and orders, for its timeline. */
export function getPartyDocuments(partyId: string, take?: number) {
  return listPartyDocuments(partyId, take);
}

/** The date of a party's most recent invoice in one direction. */
export function getPartyLastInvoiceDate(partyId: string, direction: "SALE" | "PURCHASE") {
  return getLastPartyInvoiceDate(partyId, direction);
}

/** 12 months of sales to (or purchases from) one party — the sales report, scoped. */
export function getPartySalesHistory(partyId: string, direction: "sale" | "purchase") {
  return getPartyHistory(partyId, direction);
}
