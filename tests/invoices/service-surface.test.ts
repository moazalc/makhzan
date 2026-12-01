import { describe, expect, it } from "vitest";
import * as svc from "@/modules/invoices/service";

// ---------------------------------------------------------------------------
// The public surface of the invoices service, frozen. 131 files import it, so
// splitting it into files by flow (books spec, Phase 0) must neither drop nor
// add an export. Types are guarded by tsc; this guards the runtime half, and
// a missing export here fails loudly rather than as `undefined` at a call site.
// ---------------------------------------------------------------------------

const FUNCTIONS = [
  "InvoiceError",
  "accountCurrenciesForLine",
  "addTermDays",
  "cancelOrder",
  "confirmOrder",
  "countInvoiceViews",
  "countOrderViews",
  "countPurchaseOrderViews",
  "createCreditNote",
  "createInvoiceFromOrder",
  "createInvoiceFromPO",
  "createLandedCost",
  "createOrder",
  "createPurchaseOrder",
  "createReturn",
  "creditableOf",
  "creditedTotal",
  "deleteLandedCost",
  "deliverInvoice",
  "discardCreditNote",
  "docDiscountAmountOf",
  "getCreditNoteRefundFloor",
  "getCreditNoteRefundable",
  "getDeliveryForPrint",
  "getInvoice",
  "getInvoiceCreditables",
  "getInvoiceDetail",
  "getInvoiceForPrint",
  "getLandedCost",
  "getLandedCosts",
  "getLastOrderForCustomer",
  "getLastPartyInvoiceDate",
  "getLastProductPurchase",
  "getOpenInvoiceSummary",
  "getOpenOrderSummary",
  "getOrder",
  "getOrderForPrint",
  "getOrderReceivables",
  "getPartyPriceHistory",
  "getProductAvailability",
  "getReceipt",
  "getReceiptForPrint",
  "getReturnContext",
  "giveDiscount",
  "grossBeforeDocDiscount",
  "invoiceRemaining",
  "landedRatesFor",
  "listAllPaymentAccounts",
  "listCostCategoryOptions",
  "listCreditNoteRefunds",
  "listCustomerOptions",
  "listDailyBankRate",
  "listDailyRates",
  "listInvoices",
  "listLandedCostVendorOptions",
  "listLandedCosts",
  "listOpenInvoices",
  "listOpenOrders",
  "listOrders",
  "listOverdueInvoices",
  "listPartyDocuments",
  "listPaymentAccounts",
  "listProductInvoiceLines",
  "listReceipts",
  "listRecentInvoices",
  "listSellableProductOptions",
  "listUnpaidInvoices",
  "listUnpaidVendorInvoices",
  "listVendorOptions",
  "listWarehouseStockForProducts",
  "matchInvoicesByDigits",
  "payLandedCost",
  "payVendor",
  "plannedDueDate",
  "receivableOf",
  "receivePurchaseOrder",
  "receivingStateOf",
  "refundAtCounter",
  "refundCreditNote",
  "registerPayment",
  "searchPurchasableProducts",
  "searchSellableProducts",
  "sellAtCounter",
  "setInvoiceDueDate",
  "undoDiscount",
  "updateInvoice",
  "updateLandedCost",
  "updateOrder",
  "updatePurchaseOrder",
  "updateVendorInvoice",
  "validateCreditNote",
  "validateInvoice",
  "validateVendorInvoice",
];

const VALUES = [
  "INVOICE_SORTABLE",
  "INVOICE_VIEWS",
  "LANDED_COST_SORTABLE",
  "ORDER_SORTABLE",
  "ORDER_VIEWS",
  "PRODUCT_INVOICE_SORTABLE",
  "PURCHASE_ORDER_VIEWS",
  "RECEIPT_SORTABLE",
  "SALE_INVOICE_VIEWS",
  "SELLABLE_PAGE_SIZE",
];

describe("invoices service surface", () => {
  it("exports exactly these names", () => {
    expect(Object.keys(svc).sort()).toEqual([...FUNCTIONS, ...VALUES].sort());
  });

  it.each(FUNCTIONS)("%s is a function", (name) => {
    expect(typeof (svc as Record<string, unknown>)[name]).toBe("function");
  });

  it.each(VALUES)("%s is defined", (name) => {
    expect((svc as Record<string, unknown>)[name]).toBeDefined();
  });
});
