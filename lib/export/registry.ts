import { worthInMain } from "@/lib/main-money";
import "server-only";
import { REPORT_EXPORTS } from "./reports";
import type { Column } from "@/components/data-table/types";
import {
  parseFilters,
  selectedValues,
  dateBounds,
} from "@/components/data-table/parse-filters";
import { decimalToNumber } from "@/lib/format";
import { Prisma } from "@/lib/generated/prisma/client";
import { getMainCurrency, perMainRates } from "@/lib/fx";
import { getInvoiceDetailById, getInvoiceLandedCosts, getOrderById } from "@/modules/invoices/queries";
import { invoiceLineColumns } from "@/modules/invoices/invoice-line-columns";
import { invoiceMoneyView, wantsMainView } from "@/modules/invoices/money-view";
import { purchaseLineColumns } from "@/modules/invoices/purchase-line-columns";
import { orderLineColumns } from "@/modules/invoices/order-line-columns";
import {
  ORDER_LINE_SORTABLE,
  sortOrderLines,
  PURCHASE_LINE_SORTABLE,
  INVOICE_LINE_SORTABLE,
  filterInvoiceLines,
  invoiceLineFilters,
  sortInvoiceLines,
} from "@/modules/invoices/line-list";
import type {
  StockMovementType,
  InvoiceStatus,
  CreditDirection,
  Currency,
} from "@/lib/generated/prisma/client";
import type { AuditResult } from "@/lib/generated/prisma/enums";

import {
  getProducts,
  getCategoryOptions,
  getManufacturerOptions,
  getProductCategoryNames,
} from "@/modules/products/queries";
import { PRODUCT_SORTABLE } from "@/modules/products/service";
import {
  productTemplateColumns,
  type ProductExportRow,
} from "@/modules/products/export-columns";
import { productFilters, stockFilterValue } from "@/modules/products/filters";

import { getThirdParties, getStatement, getPartyFigures } from "@/modules/third-parties/queries";
import { flattenStatement } from "@/modules/third-parties/statement";
import { statementExportColumns } from "@/modules/third-parties/statement-columns";
import {
  parseStatementUrl,
  statementQuery,
} from "@/modules/third-parties/statement-params";
import {
  THIRD_PARTY_SORTABLE,
  THIRD_PARTY_VIEWS,
  type ThirdPartyTypeFilter,
  type ThirdPartyView,
} from "@/modules/third-parties/service";
import {
  kindLabel,
  thirdPartyColumns,
  type ThirdPartyListRow,
} from "@/modules/third-parties/columns";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { thirdPartyFilters } from "@/modules/third-parties/filters";

import {
  getStockLevels,
  getMovements,
  getWarehouseOptions,
  getPrintableReorderReport,
} from "@/modules/warehouses/queries";
import {
  MOVEMENT_SORTABLE,
  type StockLevelRow,
  type PrintableReorderReport,
} from "@/modules/warehouses/service";
import { stockColumns } from "@/modules/warehouses/stock-columns";
import { movementColumns } from "@/modules/warehouses/movement-columns";
import { movementFilters } from "@/modules/warehouses/filters";

import {
  getInvoices,
  getVendorInvoices,
  getLandedCostList,
  getLandedCostVendors,
} from "@/modules/invoices/queries";
import {
  INVOICE_SORTABLE,
  INVOICE_VIEWS,
  SALE_INVOICE_VIEWS,
  LANDED_COST_SORTABLE,
  type InvoiceRow,
  type InvoiceView,
} from "@/modules/invoices/service";
import { landedCostColumns } from "@/modules/invoices/landed-cost-columns";
import { invoiceColumns } from "@/modules/invoices/invoice-columns";
import { vendorInvoiceColumns } from "@/modules/invoices/vendor-invoice-columns";
import {
  invoiceFilters,
  landedCostFilters,
  saleInvoiceExtraFilters,
  saleInvoiceExtraParams,
} from "@/modules/invoices/filters";

import {
  getTransactions,
  getAccountCounterparties,
  getAccountOptions,
  getCreditBalances,
  getAccountCreditSettlements,
  getExpenses,
  getExpenseCategories,
  getLoans,
  getPayslips,
  getPartySettlements,
} from "@/modules/banking/queries";
import {
  TXN_SORTABLE,
  EXPENSE_SORTABLE,
  EXPENSE_VIEWS,
  type ExpenseView,
  LOAN_SORTABLE,
  PAYSLIP_SORTABLE,
  type LedgerRow,
  type CreditBalanceRow,
  CreditEntryRow,
  type ExpenseRow,
  type LoanRow,
  type PayslipRow,
} from "@/modules/banking/service";
import { transactionColumns } from "@/modules/banking/transaction-columns";
import { creditColumns } from "@/modules/banking/credit-columns";
import { accountCreditColumns } from "@/modules/banking/account-credit-columns";
import { expenseColumns } from "@/modules/banking/expense-columns";
import { loanColumns } from "@/modules/banking/loan-columns";
import { payslipColumns } from "@/modules/banking/payslip-columns";
import { settlementColumns } from "@/modules/banking/settlement-columns";
import {
  SETTLEMENT_SORTABLE,
  type SettlementRow,
} from "@/modules/banking/settlements";
import {
  creditFilters,
  expenseFilters,
  loanFilters,
  transferFilters,
  accountTransactionFilters,
  accountTransactionFilterParams,
} from "@/modules/banking/filters";

import { getAuditLogs, getAuditFilterOptions } from "@/modules/audit/queries";
import { AUDIT_SORTABLE, type AuditRow } from "@/modules/audit/service";
import { auditColumns } from "@/modules/audit/columns";
import { auditFilters } from "@/modules/audit/filters";
import { entryColumns } from "@/modules/books/entry-columns";
import { ledgerColumns } from "@/modules/books/ledger-columns";
import type { LedgerViewRow } from "@/modules/books/ledger";
import { trialBalanceExportColumns } from "@/modules/books/trial-balance-columns";
import { ledgerHeldCurrency, loadJournal, loadLedger, loadTrialBalance } from "@/modules/books/list";
import { ENTRY_SORTABLE } from "@/modules/books/queries";

import {
  defineExport,
  exportOnlyColumn,
  requireParam,
  ExportInputError,
  type AnyExportResource,
  type RawParams,
} from "./types";

/** What the row's amount is worth in the main currency, beside the amount that really moved. */
function mainValueColumn<Row>(main: string, value: (row: Row) => Prisma.Decimal | null): Column<Row> {
  return exportOnlyColumn<Row>({
    id: "mainValue",
    header: { en: `Value (${main})`, ar: `القيمة (${main})` },
    exportValue: (row) => decimalToNumber(value(row)),
    exportFormat: "money",
  });
}

// ---------------------------------------------------------------------------
// EXPORTABLES — the catalog (spec §5.3).
//
// Every entry does the SAME two things its page does, in the same order: parse
// the URL into filters, then call the module's own list query. Nothing here
// queries Prisma. That is the property that makes "export exactly what I'm
// looking at" true rather than aspirational, and it is worth protecting: if a
// list ever grows a filter, this file changes in exactly one line, next to the
// page's own.
//
// The columns come straight from the page's `*-columns.tsx` array, filtered to
// those declaring an `exportValue`. Money columns are exported as bare numbers
// so a spreadsheet can sum them, so most resources append an export-only
// currency column — otherwise "1200" would be an unanswerable question.
// ---------------------------------------------------------------------------

const CURRENCY = { en: "Currency", ar: "العملة" };

type ReorderRow = PrintableReorderReport["rows"][number];

export const EXPORTABLES: Record<string, AnyExportResource> = {
  // The one export that is NOT the page's columns: products come back in.
  // A shop exports its catalogue, edits it in Excel and re-imports it, so the
  // file is the import template — same columns, same order, same headers — and
  // the round trip needs no mapping step. See modules/products/export-columns.
  products: defineExport({
    key: "products",
    permission: "products:read",
    title: { en: "Products", ar: "المنتجات" },
    sortable: PRODUCT_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
    columns: () => productTemplateColumns,
    load: async ({ raw, params }) => {
      const filters = parseFilters(
        raw,
        productFilters(await getCategoryOptions(), await getManufacturerOptions()),
      );
      const { rows, total } = await getProducts({
        ...params,
        status: filters.status.values[0] === "archived" ? "archived" : "active",
        category: filters.category.values[0],
        manufacturer: filters.manufacturer.values[0],
        nature: selectedValues(filters.nature),
        stock: stockFilterValue(filters.stock.values[0]),
      });

      // The template has a Categories column and the list query has no join for
      // it, so it is filled in per chunk — after the page is known, exactly as
      // the list does for photos.
      const names = await getProductCategoryNames(rows.map((row) => row.id));
      const withCategories: ProductExportRow[] = rows.map((row) => ({
        ...row,
        categoryNames: names.get(row.id) ?? [],
      }));

      return { rows: withCategories, total };
    },
  }),

  // Books 3a: the journal, one account's ledger and the trial balance.
  "books-journal": defineExport({
    key: "books-journal",
    permission: "books:read",
    title: { en: "Journal", ar: "دفتر اليومية" },
    sortable: ENTRY_SORTABLE,
    defaultSort: { field: "date", dir: "desc" },
    columns: async () => entryColumns(await getMainCurrency()),
    load: async ({ raw, params }) => {
      const { rows, total } = await loadJournal(raw, params);
      return { rows, total };
    },
  }),

  "books-ledger": defineExport({
    key: "books-ledger",
    permission: "books:read",
    title: { en: "Account ledger", ar: "دفتر الحساب" },
    sortable: [],
    columns: async (raw) => [
      // The held running balance column depends on the account and the currency filter.
      ...ledgerColumns(await getMainCurrency(), await ledgerHeldCurrency(raw)),
      exportOnlyColumn<LedgerViewRow>({ id: "currency", header: CURRENCY, exportValue: (row) => row.currency }),
    ],
    load: async ({ raw, params }) => {
      const loaded = await loadLedger(requireParam(raw, "accountId"), raw, params);
      if (!loaded) throw new ExportInputError("accountId");
      // The opening row rides on the first chunk; total counts lines only, so chunks stay aligned.
      return { rows: loaded.rows, total: loaded.total };
    },
  }),

  "books-trial-balance": defineExport({
    key: "books-trial-balance",
    permission: "books:read",
    title: { en: "Trial balance", ar: "ميزان المراجعة" },
    sortable: [],
    columns: async () => trialBalanceExportColumns(await getMainCurrency()),
    // Not paged: a trial balance has far fewer rows than one export chunk.
    load: async ({ raw, params }) => {
      const tb = await loadTrialBalance(raw);
      return { rows: params.page === 1 ? tb.rows : [], total: tb.rows.length };
    },
  }),

  "third-parties": defineExport({
    key: "third-parties",
    permission: "third-parties:read",
    title: { en: "Third parties", ar: "الأطراف" },
    sortable: THIRD_PARTY_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
    columns: () => {
      const header = (key: keyof typeof en.thirdParties.columns) => ({
        en: en.thirdParties.columns[key],
        ar: ar.thirdParties.columns[key],
      });
      return [
        ...thirdPartyColumns,
        // The file keeps what the screen folds under the name.
        exportOnlyColumn<ThirdPartyListRow>({ id: "code", header: header("code"), exportValue: (row) => row.code }),
        exportOnlyColumn<ThirdPartyListRow>({
          id: "kind",
          header: header("kind"),
          exportValue: (row, { locale }) => kindLabel(row, locale),
        }),
        exportOnlyColumn<ThirdPartyListRow>({ id: "city", header: header("city"), exportValue: (row) => row.city }),
        exportOnlyColumn<ThirdPartyListRow>({
          id: "createdAt",
          header: header("created"),
          exportValue: (row) => row.createdAt,
          exportFormat: "date",
        }),
      ];
    },
    load: async ({ raw, params }) => {
      // The same filters and chip the screen applied, so the file is the list —
      // with the same money beside each row, behind the same grants.
      const filters = parseFilters(raw, thirdPartyFilters);
      const user = await getCurrentUser();
      const access = { balances: can(user, "banking:read"), invoices: can(user, "invoices:read") };
      const view = typeof raw.view === "string" ? (raw.view as ThirdPartyView) : null;
      const allowed =
        view && THIRD_PARTY_VIEWS.includes(view) && (view === "late" ? access.invoices : access.balances);
      const result = await getThirdParties({
        ...params,
        type: filters.type.values[0] as ThirdPartyTypeFilter,
        status: filters.status.values[0] === "archived" ? "archived" : "active",
        view: allowed ? view : undefined,
      });
      const figures = await getPartyFigures(result.rows.map((r) => r.id), access);
      return {
        ...result,
        rows: result.rows.map((row): ThirdPartyListRow => ({ ...row, figures: figures.get(row.id) })),
      };
    },
  }),

  // Stock is always read in the context of one warehouse (there is no global
  // stock page), so `warehouseId` is required rather than optional.
  "stock-levels": defineExport({
    key: "stock-levels",
    permission: "stock:read",
    title: { en: "Stock levels", ar: "أرصدة المخزون" },
    sortable: [],
    columns: async () => [
      // The row-actions column carries no `exportValue`, so neither the empty
      // warehouse list nor `canAdjust` it would otherwise need ever matters —
      // a spreadsheet has no menus. `measureCurrency` does matter: the cost and
      // stock-value columns are denominated in it.
      ...stockColumns({
        warehouses: [],
        canAdjust: false,
        measureCurrency: await getMainCurrency(),
      }),
      exportOnlyColumn<StockLevelRow>({
        id: "warehouse",
        header: { en: "Warehouse", ar: "المستودع" },
        exportValue: (row) => row.warehouse.name,
      }),
      exportOnlyColumn<StockLevelRow>({
        id: "currency",
        header: CURRENCY,
        // The product's LIST-PRICE currency (what sellPrice/retailPrice are in),
        // not the cost columns' — those are base. See stockColumns.
        exportValue: (row) => row.product.currency,
      }),
    ],
    load: ({ raw, params }) =>
      getStockLevels({
        ...params,
        warehouseId: requireParam(raw, "warehouseId"),
        // The page's Low / Out chip — without it the file was every product
        // whichever chip the person had picked.
        state: raw.state === "low" || raw.state === "out" ? raw.state : undefined,
      }),
  }),

  "stock-movements": defineExport({
    key: "stock-movements",
    permission: "stock:read",
    title: { en: "Stock movements", ar: "حركات المخزون" },
    sortable: MOVEMENT_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
    columns: () => movementColumns({ showWarehouse: true }),
    load: async ({ raw, params }) => {
      const filters = parseFilters(raw, movementFilters(await getWarehouseOptions()));
      const { from, to } = dateBounds(filters.date);
      return getMovements({
        ...params,
        type: selectedValues<StockMovementType>(filters.type),
        // A per-warehouse tab passes its id in the query string; the global
        // register has the chip instead. Either way it lands here.
        warehouseId:
          filters.warehouseId.values[0] ??
          (Array.isArray(raw.warehouseId) ? raw.warehouseId[0] : raw.warehouseId),
        dateFrom: from,
        dateTo: to,
      });
    },
  }),

  /**
   * The reorder report as a spreadsheet. It existed only as A4 paper, which is
   * the wrong medium for its actual use: the sheet gets carried to a supplier
   * and then re-typed into an order, and the re-typing is where the wrong part
   * number gets ordered.
   *
   * Unlike every other resource here it has no list service — the report is a
   * whole computed answer (every product under its threshold, most-depleted
   * first) and slicing THAT is what pagination means, exactly as the party
   * statement does. There is nothing to filter, so the URL is ignored.
   */
  "reorder-report": defineExport({
    key: "reorder-report",
    permission: "stock:read",
    title: { en: "Reorder report", ar: "تقرير إعادة الطلب" },
    sortable: [],
    columns: () => {
      const col = (
        id: string,
        header: { en: string; ar: string },
        exportValue: NonNullable<Column<ReorderRow>["exportValue"]>,
        exportFormat?: Column<ReorderRow>["exportFormat"],
      ) => exportOnlyColumn<ReorderRow>({ id, header, exportValue, exportFormat });

      return [
        col("ref", { en: "Code", ar: "الرمز" }, (row) => row.ref),
        col("label", { en: "Description", ar: "الوصف" }, (row) => row.label),
        // The numbers a part is known by OUTSIDE this system. They are the
        // reason the report is worth exporting at all — an internal ref orders
        // nothing from anybody.
        col("alternativeNumber", { en: "Alt. no.", ar: "الرقم البديل" }, (row) => row.alternativeNumber),
        col("oemNumber", { en: "OEM", ar: "رقم الشركة" }, (row) => row.oemNumber),
        col(
          "manufacturer",
          { en: "Manufacturer", ar: "الصانع" },
          (row, { locale }) =>
            (locale === "ar" ? row.manufacturer : row.manufacturerEn ?? row.manufacturer),
        ),
        col("onHand", { en: "On hand", ar: "المتوفر" }, (row) => Number(row.onHand), "number"),
        col("minStock", { en: "Minimum", ar: "الحد الأدنى" }, (row) => Number(row.minStock), "number"),
        // The column somebody actually types into a purchase order.
        col("shortfall", { en: "To order", ar: "للطلب" }, (row) => Number(row.shortfall), "number"),
      ];
    },
    load: async ({ params }) => {
      const { doc } = await getPrintableReorderReport();
      const start = (params.page - 1) * params.pageSize;
      return { rows: doc.rows.slice(start, start + params.pageSize), total: doc.rows.length };
    },
  }),

  invoices: defineExport({
    key: "invoices",
    permission: "invoices:read",
    title: { en: "Invoices", ar: "الفواتير" },
    sortable: INVOICE_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
    columns: async () => [
      ...invoiceColumns,
      // The screen shows what is still owed; the file keeps what was paid too,
      // as it always had, for whoever reconciles it.
      exportOnlyColumn<InvoiceRow>({
        id: "paid",
        header: { en: "Paid", ar: "المدفوع" },
        exportValue: (row) => decimalToNumber(row.paidAmount),
        exportFormat: "money",
      }),
      exportOnlyColumn<InvoiceRow>({ id: "currency", header: CURRENCY, exportValue: (row) => row.currency }),
      mainValueColumn<InvoiceRow>(await getMainCurrency(), (row) => row.totalMain),
    ],
    load: async ({ raw, params }) => {
      // The same filters and chip the screen applied, so the file is the list.
      // The account options are data-driven, so the defs are rebuilt as the page
      // builds them or `parseFilters` would discard a selected account.
      const filters = parseFilters(raw, [
        ...invoiceFilters,
        ...saleInvoiceExtraFilters(await getAccountOptions()),
      ]);
      const { from, to } = dateBounds(filters.date);
      const view = typeof raw.view === "string" ? raw.view : null;
      return getInvoices({
        ...params,
        status: selectedValues<InvoiceStatus>(filters.status),
        dateFrom: from,
        dateTo: to,
        customerId: typeof raw.customerId === "string" ? raw.customerId : undefined,
        view: (SALE_INVOICE_VIEWS as readonly string[]).includes(view ?? "") ? (view as InvoiceView) : undefined,
        ...saleInvoiceExtraParams(filters),
      });
    },
  }),

  "purchase-invoices": defineExport({
    key: "purchase-invoices",
    permission: "invoices:read",
    title: { en: "Purchase invoices", ar: "فواتير الشراء" },
    sortable: INVOICE_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
    columns: async () => [
      ...vendorInvoiceColumns,
      // As on the sales export: the screen shows what is still to pay, the
      // file keeps what was paid too.
      exportOnlyColumn<InvoiceRow>({
        id: "paid",
        header: { en: "Paid", ar: "المدفوع" },
        exportValue: (row) => decimalToNumber(row.paidAmount),
        exportFormat: "money",
      }),
      exportOnlyColumn<InvoiceRow>({ id: "currency", header: CURRENCY, exportValue: (row) => row.currency }),
      mainValueColumn<InvoiceRow>(await getMainCurrency(), (row) => row.totalMain),
    ],
    load: ({ raw, params }) => {
      // The same filters and chip the screen applied, so the file is the list.
      const filters = parseFilters(raw, invoiceFilters);
      const { from, to } = dateBounds(filters.date);
      const view = typeof raw.view === "string" ? raw.view : null;
      return getVendorInvoices({
        ...params,
        status: selectedValues<InvoiceStatus>(filters.status),
        dateFrom: from,
        dateTo: to,
        customerId: typeof raw.customerId === "string" ? raw.customerId : undefined,
        view: (INVOICE_VIEWS as readonly string[]).includes(view ?? "") ? (view as InvoiceView) : undefined,
      });
    },
  }),

  // Landed costs across every shipment (spec §3.5.8). Reuses the page's own
  // filters and list query per §5.3, so the file matches what is on screen.
  // Only summable at all because every total is in the main currency.
  "landed-costs": defineExport({
    key: "landed-costs",
    permission: "invoices:read",
    title: { en: "Landed costs", ar: "تكاليف الاستيراد" },
    sortable: LANDED_COST_SORTABLE,
    defaultSort: { field: "date", dir: "desc" },
    columns: async () => landedCostColumns(await getMainCurrency()),
    load: async ({ raw, params }) => {
      // The vendor chip's options are data-driven, so the definitions have to be
      // rebuilt here exactly as the page builds them or `parseFilters` would
      // discard a selected vendor as unknown.
      const defs = landedCostFilters(await getLandedCostVendors());
      const filters = parseFilters(raw, defs);
      const { from, to } = dateBounds(filters.date);
      return getLandedCostList({
        ...params,
        status: selectedValues<"UNPAID" | "PARTIAL" | "PAID">(filters.status),
        vendorId: selectedValues<string>(filters.vendor)?.[0],
        dateFrom: from,
        dateTo: to,
      });
    },
  }),

  // An invoice's products tab. The lines come with the document rather than
  // from a paged query, so the same in-memory filter/sort the page uses runs
  // here and the chunked reader is served by slicing.
  "invoice-lines": defineExport({
    key: "invoice-lines",
    permission: "invoices:read",
    title: { en: "Invoice items", ar: "أصناف الفاتورة" },
    sortable: INVOICE_LINE_SORTABLE,
    // The invoice only decides the money view (document currency, or the main
    // one when the page's toggle is on); without one — the registry's own checks — the
    // columns are the same, stated in the main currency.
    columns: async (raw) => {
      const main = await getMainCurrency();
      const id = typeof raw.invoiceId === "string" ? raw.invoiceId : undefined;
      const invoice = id ? await getInvoiceDetailById(id) : null;
      const doc = invoice ?? { currency: main, rateToMain: new Prisma.Decimal(1) };
      return invoiceLineColumns(invoiceMoneyView(doc, main, wantsMainView(raw)));
    },
    load: async ({ raw, params }) => {
      const invoice = await invoiceForExport(raw);
      const filters = parseFilters(raw, invoiceLineFilters(invoice.lines));
      const rows = sortInvoiceLines(
        filterInvoiceLines(invoice.lines, {
          q: params.q,
          brand: filters.brand.values,
          car: filters.car.values,
        }),
        params.sort,
      );
      const start = (params.page - 1) * params.pageSize;
      return { rows: rows.slice(start, start + params.pageSize), total: rows.length };
    },
  }),

  // A purchase invoice's items tab — the same in-memory list as the sales one,
  // with the landed-cost multiplier the page applies to its cost columns.
  "purchase-invoice-lines": defineExport({
    key: "purchase-invoice-lines",
    permission: "invoices:read",
    title: { en: "Purchase invoice items", ar: "أصناف فاتورة الشراء" },
    sortable: PURCHASE_LINE_SORTABLE,
    columns: async (raw) => {
      const main = await getMainCurrency();
      const id = typeof raw.invoiceId === "string" ? raw.invoiceId : undefined;
      const invoice = id ? await getInvoiceDetailById(id) : null;
      const landed = invoice && invoice.type !== "CREDIT_NOTE" ? await getInvoiceLandedCosts(invoice.id) : null;
      const doc = invoice ?? { currency: main, rateToMain: new Prisma.Decimal(1) };
      return purchaseLineColumns(
        invoiceMoneyView(doc, main, wantsMainView(raw)),
        landed ? Number(landed.rate) : 1,
      );
    },
    load: async ({ raw, params }) => {
      const invoice = await invoiceForExport(raw);
      const filters = parseFilters(raw, invoiceLineFilters(invoice.lines));
      const rows = sortInvoiceLines(
        filterInvoiceLines(invoice.lines, {
          q: params.q,
          brand: filters.brand.values,
          car: filters.car.values,
        }),
        params.sort,
      );
      const start = (params.page - 1) * params.pageSize;
      return { rows: rows.slice(start, start + params.pageSize), total: rows.length };
    },
  }),

  // A sale or purchase order's lines tab. The order decides the currency, the
  // document discount folded into each line total, and the cost/price wording.
  "order-lines": defineExport({
    key: "order-lines",
    permission: "invoices:read",
    title: { en: "Order items", ar: "أصناف الطلب" },
    sortable: ORDER_LINE_SORTABLE,
    columns: async (raw) => {
      const id = typeof raw.orderId === "string" ? raw.orderId : undefined;
      const order = id ? await getOrderById(id) : null;
      return orderLineColumns({
        view: order
          ? invoiceMoneyView(order, await getMainCurrency(), true)
          : { currency: await getMainCurrency(), m: Number },
        docDiscountPct: order ? Number(order.discountPct.toString()) : 0,
        purchase: order?.direction === "PURCHASE",
      });
    },
    load: async ({ raw, params }) => {
      const id = requireParam(raw, "orderId");
      const order = await getOrderById(id);
      if (!order) throw new ExportInputError("orderId");
      const filters = parseFilters(raw, invoiceLineFilters(order.lines));
      const rows = sortOrderLines(
        filterInvoiceLines(order.lines, {
          q: params.q,
          brand: filters.brand.values,
          car: filters.car.values,
        }),
        params.sort,
        Number(order.discountPct.toString()),
      );
      const start = (params.page - 1) * params.pageSize;
      return { rows: rows.slice(start, start + params.pageSize), total: rows.length };
    },
  }),

  // The account column is shown even though the page hides it on a single
  // account's tab: a file that leaves its own scope implicit is a file nobody
  // can reconcile six months later.
  "account-transactions": defineExport({
    key: "account-transactions",
    permission: "banking:read",
    title: { en: "Account transactions", ar: "حركات الحساب" },
    sortable: TXN_SORTABLE,
    defaultSort: { field: "valueDate", dir: "desc" },
    columns: async () => [
      ...transactionColumns({ showAccount: true }),
      exportOnlyColumn<LedgerRow>({
        id: "currency",
        header: CURRENCY,
        exportValue: (row) => row.account.currency,
      }),
      mainValueColumn<LedgerRow>(await getMainCurrency(), (row) => row.amountDeltaMain),
    ],
    load: async ({ raw, params }) =>
      getTransactions({
        ...params,
        accountId: requireParam(raw, "accountId"),
        // The in/out chip and the date/type/party filters on the account page,
        // rebuilt exactly as the page builds them so the file is the list.
        direction: raw.dir === "in" || raw.dir === "out" ? raw.dir : undefined,
        ...accountTransactionFilterParams(
          parseFilters(
            raw,
            accountTransactionFilters(await getAccountCounterparties(requireParam(raw, "accountId"))),
          ),
        ),
      }),
  }),

  /**
   * The statement of account. Unlike every other resource here it is not a
   * paged list service: `getPartyStatement` computes a whole statement — blocks,
   * opening balances, a running balance — and slicing THAT is what pagination
   * means. So the loader builds it and slices the flattened rows.
   *
   * Rebuilding per chunk would be wasteful, but a party's statement is hundreds
   * of rows, not thousands: one chunk covers it in practice, and `maxRows`
   * bounds the pathological case.
   *
   * The URL params are read the same way the page reads them, so the export is
   * the statement on screen — same date range, same currency/direction filter.
   */
  "party-statement": defineExport({
    key: "party-statement",
    permission: "banking:read",
    title: { en: "Statement of account", ar: "كشف حساب" },
    sortable: [],
    columns: async () => statementExportColumns(await getMainCurrency()),
    load: async ({ raw, params }) => {
      const statement = await getStatement(
        // The same reader the statement tab and the print route use, so all
        // three agree on what a given query string means.
        statementQuery(requireParam(raw, "partyId"), parseStatementUrl(raw)),
      );
      const rows = flattenStatement(statement);
      const start = (params.page - 1) * params.pageSize;
      return { rows: rows.slice(start, start + params.pageSize), total: rows.length };
    },
    maxRows: 20_000,
  }),

  "credit-balances": defineExport({
    key: "credit-balances",
    permission: "banking:read",
    title: { en: "Credit balances", ar: "أرصدة الآجل" },
    sortable: [],
    // An open balance has no rate of its own: it is worth what today's rate says.
    columns: async () => {
      const [main, perMain] = await Promise.all([getMainCurrency(), perMainRates()]);
      return [
        ...creditColumns,
        mainValueColumn<CreditBalanceRow>(main, (row) => worthInMain(row.balance, perMain[row.currency])),
      ];
    },
    load: ({ raw, params }) => {
      const filters = parseFilters(raw, creditFilters);
      return getCreditBalances({
        ...params,
        direction: selectedValues<CreditDirection>(filters.direction),
        currency: selectedValues<Currency>(filters.currency),
        outstanding: filters.outstanding.values.length > 0,
      });
    },
  }),

  "credit-entries": defineExport({
    key: "credit-entries",
    permission: "banking:read",
    title: { en: "Credit entries", ar: "حركات الآجل" },
    sortable: [],
    columns: async () => [
      ...accountCreditColumns,
      exportOnlyColumn<CreditEntryRow>({ id: "currency", header: CURRENCY, exportValue: (row) => row.currency }),
      mainValueColumn<CreditEntryRow>(await getMainCurrency(), (row) => row.amountDeltaMain),
    ],
    load: ({ raw, params }) =>
      getAccountCreditSettlements({ ...params, accountId: requireParam(raw, "accountId") }),
  }),

  expenses: defineExport({
    key: "expenses",
    permission: "expenses:manage",
    title: { en: "Expenses", ar: "المصروفات" },
    sortable: EXPENSE_SORTABLE,
    defaultSort: { field: "date", dir: "desc" },
    columns: async () => [
      ...expenseColumns,
      exportOnlyColumn<ExpenseRow>({ id: "currency", header: CURRENCY, exportValue: (row) => row.currency }),
      exportOnlyColumn<ExpenseRow>({
        id: "paid",
        header: { en: "Paid", ar: "المدفوع" },
        exportValue: (row) => decimalToNumber(row.paidAmount),
        exportFormat: "money",
      }),
      mainValueColumn<ExpenseRow>(await getMainCurrency(), (row) => row.amountMain),
    ],
    load: async ({ raw, params }) => {
      const filters = parseFilters(raw, expenseFilters(await getExpenseCategories()));
      const { from, to } = dateBounds(filters.date);
      const view = typeof raw.view === "string" ? raw.view : null;
      return getExpenses({
        ...params,
        categoryId: filters.categoryId.values[0],
        status: selectedValues<"UNPAID" | "PARTIAL" | "PAID">(filters.status),
        dateFrom: from,
        dateTo: to,
        // The chip on screen, so the file is the list.
        view: EXPENSE_VIEWS.includes(view as ExpenseView) ? (view as ExpenseView) : undefined,
      });
    },
  }),

  "party-settlements": defineExport({
    key: "party-settlements",
    permission: "banking:read",
    title: { en: "Party settlements", ar: "التسويات بين الأطراف" },
    sortable: SETTLEMENT_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
    columns: async () => [
      ...settlementColumns,
      // Both legs' currencies, which the screen carries inside its money cells.
      exportOnlyColumn<SettlementRow>({
        id: "fromCurrency",
        header: CURRENCY,
        exportValue: (row) => row.fromCurrency,
      }),
      exportOnlyColumn<SettlementRow>({
        id: "toCurrency",
        header: { en: "Received currency", ar: "عملة المستلم" },
        exportValue: (row) => row.toCurrency,
      }),
      exportOnlyColumn<SettlementRow>({
        id: "rate",
        header: { en: "Agreed rate", ar: "السعر المتّفق عليه" },
        exportValue: (row) => Number(row.rate),
        exportFormat: "number",
      }),
      mainValueColumn<SettlementRow>(await getMainCurrency(), (row) => row.fromMain),
    ],
    load: ({ raw, params }) => {
      const filters = parseFilters(raw, transferFilters);
      const { from, to } = dateBounds(filters.date);
      return getPartySettlements({ ...params, dateFrom: from, dateTo: to });
    },
  }),

  loans: defineExport({
    key: "loans",
    permission: "loans:manage",
    title: { en: "Loans", ar: "القروض" },
    sortable: LOAN_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
    columns: async () => [
      ...loanColumns,
      exportOnlyColumn<LoanRow>({ id: "currency", header: CURRENCY, exportValue: (row) => row.currency }),
      mainValueColumn<LoanRow>(await getMainCurrency(), (row) => row.principalMain),
    ],
    load: ({ raw, params }) => {
      const filters = parseFilters(raw, loanFilters);
      const { from, to } = dateBounds(filters.date);
      return getLoans({
        ...params,
        status: selectedValues<"OPEN" | "SETTLED" | "REVERSED">(filters.status),
        dateFrom: from,
        dateTo: to,
      });
    },
  }),

  payslips: defineExport({
    key: "payslips",
    permission: "salaries:manage",
    title: { en: "Payslips", ar: "قسائم الرواتب" },
    sortable: PAYSLIP_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
    columns: async () => [
      ...payslipColumns(),
      exportOnlyColumn<PayslipRow>({ id: "currency", header: CURRENCY, exportValue: (row) => row.currency }),
      exportOnlyColumn<PayslipRow>({
        id: "paid",
        header: { en: "Paid", ar: "المدفوع" },
        exportValue: (row) => decimalToNumber(row.paidAmount),
        exportFormat: "money",
      }),
      exportOnlyColumn<PayslipRow>({
        id: "advanceDeducted",
        header: { en: "Advance deducted", ar: "خصم السلف" },
        exportValue: (row) => decimalToNumber(row.advanceDeducted),
        exportFormat: "money",
      }),
      mainValueColumn<PayslipRow>(await getMainCurrency(), (row) => row.grossSalaryMain),
    ],
    load: ({ params }) => getPayslips(params),
  }),

  // The one export whose file is deliberately WIDER than its page: the trail is
  // read outside the app (a dispute, an incident review), where the request id
  // and the client address are the point.
  audit: defineExport({
    key: "audit",
    permission: "audit:read",
    title: { en: "Audit log", ar: "سجل التدقيق" },
    sortable: AUDIT_SORTABLE,
    defaultSort: { field: "at", dir: "desc" },
    columns: () => [
      ...auditColumns,
      exportOnlyColumn<AuditRow>({
        id: "userEmailRaw",
        header: { en: "User email", ar: "بريد المستخدم" },
        exportValue: (row) => row.userEmail,
      }),
      exportOnlyColumn<AuditRow>({
        id: "actionKey",
        header: { en: "Action key", ar: "مفتاح الإجراء" },
        exportValue: (row) => row.action,
      }),
      exportOnlyColumn<AuditRow>({
        id: "entityType",
        header: { en: "Record type", ar: "نوع السجل" },
        exportValue: (row) => row.entityType,
      }),
      exportOnlyColumn<AuditRow>({
        id: "ip",
        header: { en: "IP address", ar: "عنوان IP" },
        exportValue: (row) => row.ip,
      }),
      exportOnlyColumn<AuditRow>({
        id: "requestId",
        header: { en: "Request id", ar: "معرف الطلب" },
        exportValue: (row) => row.requestId,
      }),
      exportOnlyColumn<AuditRow>({
        id: "error",
        header: { en: "Error", ar: "الخطأ" },
        exportValue: (row) => row.error,
      }),
    ],
    load: async ({ raw, params }) => {
      const filters = parseFilters(raw, auditFilters(await getAuditFilterOptions()));
      const at = dateBounds(filters.at);
      return getAuditLogs({
        ...params,
        action: selectedValues(filters.action),
        userId: selectedValues(filters.user)?.[0],
        result: selectedValues<AuditResult>(filters.result),
        entityType: selectedValues(filters.entity),
        from: at.from,
        to: at.to,
      });
    },
  }),
  // Every report, reflected from the report catalogue. A loop rather than an
  // entry per report: a report already declares columns, a localized title and
  // a permission, which is the whole contract. Adding a report gives you its
  // spreadsheet without a second piece of work that can be forgotten.
  ...REPORT_EXPORTS,
};

export function findExportable(key: string): AnyExportResource | null {
  return Object.hasOwn(EXPORTABLES, key) ? EXPORTABLES[key] : null;
}

export const EXPORT_KEYS = Object.keys(EXPORTABLES);

/** The invoice an `invoice-lines` export is about — a missing or unknown id is a 400. */
async function invoiceForExport(raw: RawParams) {
  const id = requireParam(raw, "invoiceId");
  const invoice = await getInvoiceDetailById(id);
  if (!invoice) throw new ExportInputError("invoiceId");
  return invoice;
}
