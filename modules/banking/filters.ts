import type {
  FilterDef,
  FilterOption,
} from "@/components/data-table/filter-types";
import { CURRENCIES } from "@/lib/currencies";
import { ACCOUNT_COLORS, ACCOUNT_COLOR_SPEC } from "./colors";

// Filter chips for the banking-module lists. Static option labels mirror the
// status/currency dictionaries; dynamic option sets (expense categories) are
// built per-request from data the page already fetches.

const statusLabel = { en: "Status", ar: "الحالة" };
const dateFilter: FilterDef = {
  id: "date",
  type: "date-range",
  label: { en: "Date", ar: "التاريخ" },
};

// Derived from lib/currencies.ts, not restated: a currency added there has to
// show up in the filter chips too, and a hand-kept copy is a chip that quietly
// hides rows.
const currencyOptions: FilterOption[] = CURRENCIES.map((c) => ({
  value: c.code,
  label: { en: c.code, ar: c.symbolAr },
}));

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

// Derived from the palette, same rule as currencies: a colour added to
// colors.ts must chip itself, or it becomes a colour you can set but not find.
const colorOptions: FilterOption[] = ACCOUNT_COLORS.map((value) => {
  const spec = ACCOUNT_COLOR_SPEC[value];
  return {
    value,
    label: {
      en: `${spec.emoji} ${spec.label.en}`,
      ar: `${spec.emoji} ${spec.label.ar}`,
    },
  };
});

export const accountFilters: FilterDef[] = [
  { id: "status", type: "select", label: statusLabel, options: accountStatusOptions },
  { id: "currency", type: "multi-select", label: { en: "Currency", ar: "العملة" }, options: currencyOptions },
  { id: "color", type: "multi-select", label: { en: "Color", ar: "اللون" }, options: colorOptions },
];

export const transferFilters: FilterDef[] = [dateFilter];

// الآجل. Direction and currency are what the eye is actually sorting the list
// by — "who owes me, in dinars" is one question, not three columns to scan —
// and the outstanding chip hides the settled rows, which stay on file (the
// balance row is per counterparty/currency/direction and is zeroed, not
// deleted, when the last obligation is paid off).
const creditDirectionOptions: FilterOption[] = [
  { value: "RECEIVABLE", label: { en: "Owed to me", ar: "مستحق لي" } },
  { value: "PAYABLE", label: { en: "I owe", ar: "مستحق عليّ" } },
];

export const creditFilters: FilterDef[] = [
  {
    id: "direction",
    type: "multi-select",
    label: { en: "Direction", ar: "الاتجاه" },
    options: creditDirectionOptions,
  },
  { id: "currency", type: "multi-select", label: { en: "Currency", ar: "العملة" }, options: currencyOptions },
  {
    id: "outstanding",
    type: "boolean",
    label: { en: "Outstanding only", ar: "المستحق فقط" },
  },
];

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
