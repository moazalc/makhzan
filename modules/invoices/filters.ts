import type {
  FilterDef,
  FilterOption,
} from "@/components/data-table/filter-types";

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

export const invoiceFilters: FilterDef[] = [
  { id: "status", type: "multi-select", label: statusLabel, options: invoiceStatusOptions },
  dateFilter,
];

// Credit notes share the invoice table (and its statuses).
export const creditNoteFilters = invoiceFilters;

export const orderFilters: FilterDef[] = [
  { id: "status", type: "multi-select", label: statusLabel, options: orderStatusOptions },
  dateFilter,
];

export const receiptFilters: FilterDef[] = [
  { id: "status", type: "multi-select", label: statusLabel, options: receiptStatusOptions },
  dateFilter,
];
