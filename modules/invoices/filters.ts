import type {
  FilterDef,
  FilterOption,
  ParsedFilters,
} from "@/components/data-table/filter-types";
import { selectedValues } from "@/components/data-table/parse-filters";
import { accountOptionLabel } from "@/modules/banking/colors";

// Filter chips for the invoice-module lists. Option labels mirror the status
// dictionaries (kept in sync by hand, like column headers) so a chip reads the
// same as the status badge in the table.

const invoiceStatusOptions: FilterOption[] = [
  { value: "DRAFT", label: { en: "Draft", ar: "مسودة" } },
  { value: "VALIDATED", label: { en: "Unpaid", ar: "غير مدفوعة" } },
  { value: "PARTIALLY_PAID", label: { en: "Partially paid", ar: "مدفوعة جزئيًا" } },
  { value: "PAID", label: { en: "Paid", ar: "مدفوعة" } },
  { value: "CANCELLED", label: { en: "Cancelled", ar: "ملغاة" } },
];

const orderStatusOptions: FilterOption[] = [
  { value: "DRAFT", label: { en: "Draft", ar: "مسودة" } },
  { value: "CONFIRMED", label: { en: "Confirmed", ar: "مؤكد" } },
  { value: "DELIVERED", label: { en: "Delivered", ar: "تم التسليم" } },
  { value: "CANCELLED", label: { en: "Cancelled", ar: "ملغي" } },
];

const receiptStatusOptions: FilterOption[] = [
  { value: "DRAFT", label: { en: "Draft", ar: "مسودة" } },
  { value: "VALIDATED", label: { en: "Received", ar: "مستلمة" } },
];

const statusLabel = { en: "Status", ar: "الحالة" };
const dateFilter: FilterDef = {
  id: "date",
  type: "date-range",
  label: { en: "Date", ar: "التاريخ" },
};

/** Who the document is with — built per request from the party list. */
export function partyFilter(
  parties: { id: string; name: string }[],
  label = { en: "Customer", ar: "العميل" },
): FilterDef {
  return {
    // The same param the report drill-downs and the party page already link
    // with, so every one of those links lands on a filtered list.
    id: "customerId",
    type: "select",
    label,
    options: parties.map((p) => ({ value: p.id, label: { en: p.name, ar: p.name } })),
  };
}

/** The purchase lists' party filter — the same `customerId` param. */
export function vendorFilter(parties: { id: string; name: string }[]): FilterDef {
  return partyFilter(parties, { en: "Vendor", ar: "المورّد" });
}

export const invoiceFilters: FilterDef[] = [
  { id: "status", type: "multi-select", label: statusLabel, options: invoiceStatusOptions },
  dateFilter,
];

// Returns filter on what happened to the money — the same four words their
// status chip shows (see `returnStatus`), not the stored status, which never
// leaves VALIDATED and so could never find a refunded return.
const returnStatusOptions: FilterOption[] = [
  { value: "REFUNDED", label: { en: "Refunded", ar: "مُسترد" } },
  { value: "PARTLY_REFUNDED", label: { en: "Partly refunded", ar: "مُسترد جزئيًا" } },
  { value: "CREDIT", label: { en: "Kept as credit", ar: "رصيد محفوظ" } },
  { value: "ABSORBED", label: { en: "Taken off what they owe", ar: "خُصم من المستحق" } },
];

export const creditNoteFilters: FilterDef[] = [
  { id: "status", type: "multi-select", label: statusLabel, options: returnStatusOptions },
  dateFilter,
];

export const orderFilters: FilterDef[] = [
  { id: "status", type: "multi-select", label: statusLabel, options: orderStatusOptions },
  dateFilter,
];

export const receiptFilters: FilterDef[] = [
  { id: "status", type: "multi-select", label: statusLabel, options: receiptStatusOptions },
  dateFilter,
];

const landedCostStatusOptions: FilterOption[] = [
  { value: "UNPAID", label: { en: "Unpaid", ar: "غير مدفوعة" } },
  { value: "PARTIAL", label: { en: "Partly paid", ar: "مدفوعة جزئيًا" } },
  { value: "PAID", label: { en: "Paid", ar: "مدفوعة" } },
];

/**
 * The vendor option set is DYNAMIC — built per request from the vendors that
 * actually have landed costs, so the chip never offers a filter that returns
 * nothing. Same shape as the banking module's expense-category filter.
 */
export function landedCostFilters(vendors: { id: string; name: string }[]): FilterDef[] {
  return [
    { id: "status", type: "multi-select", label: statusLabel, options: landedCostStatusOptions },
    {
      id: "vendor",
      type: "multi-select",
      label: { en: "Vendor", ar: "المورد" },
      options: vendors.map((v) => ({ value: v.id, label: { en: v.name, ar: v.name } })),
    },
    dateFilter,
  ];
}

// The product detail page's Invoices tab. Direction and type are chips here
// (and nowhere else) because this is the one list that deliberately mixes all
// four combinations — a product's whole trading history, sales and purchases,
// invoices and returns, in one table.
export const productInvoiceFilters: FilterDef[] = [
  {
    id: "direction",
    type: "select",
    label: { en: "Direction", ar: "الاتجاه" },
    options: [
      { value: "SALE", label: { en: "Sale", ar: "بيع" } },
      { value: "PURCHASE", label: { en: "Purchase", ar: "شراء" } },
    ],
  },
  {
    id: "type",
    type: "select",
    label: { en: "Type", ar: "النوع" },
    options: [
      { value: "INVOICE", label: { en: "Invoice", ar: "فاتورة" } },
      { value: "CREDIT_NOTE", label: { en: "Credit note", ar: "إشعار دائن" } },
    ],
  },
  { id: "status", type: "multi-select", label: statusLabel, options: invoiceStatusOptions },
  dateFilter,
];

// --- The sales invoice list's extra filters (2026-10-21) -----------------------

/** "Paid to account" and "Returns". The account options are every bank account. */
export function saleInvoiceExtraFilters(
  accounts: { id: string; name: string; currency: string; color: string | null }[],
): FilterDef[] {
  return [
    {
      id: "account",
      type: "multi-select",
      label: { en: "Paid to account", ar: "مدفوعة إلى حساب" },
      options: accounts.map((a) => {
        const label = accountOptionLabel(a);
        return { value: a.id, label: { en: label, ar: label } };
      }),
    },
    {
      id: "returns",
      type: "select",
      label: { en: "Returns", ar: "المرتجعات" },
      options: [
        { value: "with", label: { en: "With returns", ar: "بها مرتجعات" } },
        { value: "without", label: { en: "Without returns", ar: "بدون مرتجعات" } },
      ],
    },
  ];
}

/** The extra filters as `getInvoices` arguments — shared by the page and its export. */
export function saleInvoiceExtraParams(filters: ParsedFilters): {
  accountIds?: string[];
  returns?: "with" | "without";
} {
  const returns = filters.returns?.values[0];
  return {
    accountIds: selectedValues<string>(filters.account),
    returns: returns === "with" || returns === "without" ? returns : undefined,
  };
}
