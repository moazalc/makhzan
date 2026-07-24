import type {
  FilterDef,
  FilterOption,
} from "@/components/data-table/filter-types";

// Filter chips for the banking-module lists. Static option labels mirror the
// status/currency dictionaries; dynamic option sets (expense categories) are
// built per-request from data the page already fetches.

const statusLabel = { en: "Status", ar: "الحالة" };
const dateFilter: FilterDef = {
  id: "date",
  type: "date-range",
  label: { en: "Date", ar: "التاريخ" },
};

const currencyOptions: FilterOption[] = [
  { value: "LYD", label: { en: "LYD", ar: "د.ل" } },
  { value: "USD", label: { en: "USD", ar: "$" } },
  { value: "AED", label: { en: "AED", ar: "د.إ" } },
];

const accountStatusOptions: FilterOption[] = [
  { value: "active", label: { en: "Active", ar: "نشط" } },
  { value: "archived", label: { en: "Archived", ar: "مؤرشف" } },
];

const expenseStatusOptions: FilterOption[] = [
  { value: "UNPAID", label: { en: "Unpaid", ar: "غير مدفوع" } },
  { value: "PARTIAL", label: { en: "Partly paid", ar: "مدفوع جزئيًا" } },
  { value: "PAID", label: { en: "Paid", ar: "مدفوع" } },
];

const loanStatusOptions: FilterOption[] = [
  { value: "OPEN", label: { en: "Open", ar: "مفتوح" } },
  { value: "SETTLED", label: { en: "Settled", ar: "مسدد" } },
  { value: "REVERSED", label: { en: "Reversed", ar: "معكوس" } },
];

export const accountFilters: FilterDef[] = [
  { id: "status", type: "select", label: statusLabel, options: accountStatusOptions },
  { id: "currency", type: "multi-select", label: { en: "Currency", ar: "العملة" }, options: currencyOptions },
];

export const transferFilters: FilterDef[] = [dateFilter];

export const loanFilters: FilterDef[] = [
  { id: "status", type: "multi-select", label: statusLabel, options: loanStatusOptions },
  dateFilter,
];

export const employeeFilters: FilterDef[] = [
  { id: "status", type: "select", label: statusLabel, options: accountStatusOptions },
];

// Expenses mix a static status/date filter with a dynamic category select built
// from the categories the page loads, so it lives behind a factory.
export function expenseFilters(
  categories: { id: string; name: string; nameEn: string | null }[],
): FilterDef[] {
  return [
    {
      id: "categoryId",
      type: "select",
      label: { en: "Category", ar: "الفئة" },
      options: categories.map((c) => ({
        value: c.id,
        label: { en: c.nameEn ?? c.name, ar: c.name },
      })),
    },
    { id: "status", type: "multi-select", label: statusLabel, options: expenseStatusOptions },
    dateFilter,
  ];
}
