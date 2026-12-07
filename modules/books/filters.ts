import type { FilterDef, FilterOption } from "@/components/data-table/filter-types";
import { CURRENCIES } from "@/lib/currencies";
import type { JournalKind } from "@/lib/generated/prisma/client";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { JournalFacets } from "./queries";

// Filter chips for the books lists (books 3a, plan Decisions 6 and 10). The
// account, party and source options come from what the journal actually holds.

const KINDS: JournalKind[] = ["AUTO", "MANUAL", "REVERSAL", "REVALUATION", "OPENING"];

/** Plain names for the documents an entry can come from. An unknown type shows as its code. */
export const SOURCE_LABELS: Record<string, { en: string; ar: string }> = {
  INVOICE: { en: "Invoice", ar: "فاتورة" },
  CREDIT_NOTE: { en: "Credit note", ar: "إشعار دائن" },
  CREDIT_NOTE_REFUND: { en: "Credit note refund", ar: "رد قيمة إشعار دائن" },
  INVOICE_DISCOUNT: { en: "Late discount", ar: "خصم لاحق" },
  DELIVERY: { en: "Delivery", ar: "تسليم" },
  PAYMENT: { en: "Invoice payment", ar: "دفعة فاتورة" },
  RECEIPT: { en: "Goods receipt", ar: "استلام بضاعة" },
  LANDED_COST: { en: "Landed cost", ar: "تكلفة شحن" },
  LANDED_COST_PAYMENT: { en: "Landed cost payment", ar: "دفعة تكلفة شحن" },
  STOCK_MOVEMENT: { en: "Stock movement", ar: "حركة مخزون" },
  EXPENSE: { en: "Expense", ar: "مصروف" },
  EXPENSE_PAYMENT: { en: "Expense payment", ar: "دفعة مصروف" },
  PAYSLIP: { en: "Payslip", ar: "قسيمة راتب" },
  SALARY_PAYMENT: { en: "Salary payment", ar: "دفع راتب" },
  SALARY_ADVANCE: { en: "Salary advance", ar: "سلفة" },
  ADVANCE_REPAYMENT: { en: "Advance repayment", ar: "سداد سلفة" },
  LOAN: { en: "Loan", ar: "قرض" },
  LOAN_REPAYMENT: { en: "Loan repayment", ar: "سداد قرض" },
  BANK_TRANSFER: { en: "Transfer", ar: "تحويل" },
  MANUAL_CASH: { en: "Manual cash entry", ar: "حركة نقدية يدوية" },
  PARTY_ENTRY: { en: "Party balance", ar: "رصيد جهة" },
  PARTY_SETTLEMENT: { en: "Settlement", ar: "تسوية بين جهات" },
  OLD_SALARY_CASH: { en: "Old salary payment", ar: "دفع راتب قديم" },
  OLD_EXPENSE_CREDIT: { en: "Old expense on credit", ar: "مصروف آجل قديم" },
};

export const sourceLabel = (type: string) => SOURCE_LABELS[type] ?? { en: type, ar: type };

const kindOptions: FilterOption[] = KINDS.map((k) => ({ value: k, label: { en: en.books.kind[k], ar: ar.books.kind[k] } }));

const currencyOptions: FilterOption[] = CURRENCIES.map((c) => ({ value: c.code, label: { en: c.code, ar: c.symbolAr } }));

const partyFilter = (facets: Pick<JournalFacets, "parties">): FilterDef => ({
  id: "party",
  type: "select",
  label: { en: "Party", ar: "الجهة" },
  options: facets.parties.map((p) => ({ value: p.id, label: { en: p.name, ar: p.name } })),
});

export function journalFilters(facets: JournalFacets): FilterDef[] {
  return [
    { id: "date", type: "date-range", label: { en: "Date", ar: "التاريخ" } },
    { id: "kind", type: "multi-select", label: { en: "Kind", ar: "النوع" }, options: kindOptions },
    {
      id: "source",
      type: "multi-select",
      label: { en: "Document", ar: "المستند" },
      options: facets.sources.map((s) => ({ value: s, label: sourceLabel(s) })),
    },
    {
      id: "account",
      type: "select",
      label: { en: "Account", ar: "الحساب" },
      options: facets.accounts.map((a) => ({
        value: a.id,
        label: { en: `${a.code} ${a.nameEn ?? a.name}`, ar: `${a.code} ${a.name}` },
      })),
    },
    partyFilter(facets),
  ];
}

export function ledgerFilters(facets: Pick<JournalFacets, "parties">): FilterDef[] {
  return [partyFilter(facets), { id: "currency", type: "select", label: { en: "Currency", ar: "العملة" }, options: currencyOptions }];
}
