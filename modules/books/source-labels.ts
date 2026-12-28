// Plain names for the documents a journal entry can come from (books 3a). Pure
// data, shared by the filters, the columns and the journal search.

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
  LANDED_COST_ADJUSTMENT: { en: "Landed cost adjustment", ar: "تسوية تكلفة شحن" },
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
  BOOK_WORTH: { en: "Starting worth of an account", ar: "القيمة الابتدائية لحساب" },
  REVALUATION: { en: "Month-end revaluation", ar: "إعادة تقييم نهاية الشهر" },
};

export const sourceLabel = (type: string) => SOURCE_LABELS[type] ?? { en: type, ar: type };

/** The source types whose name, in either language, contains `term` (case-insensitive). */
export function sourceTypesNamed(term: string): string[] {
  const t = term.toLowerCase();
  return Object.entries(SOURCE_LABELS)
    .filter(([, l]) => l.en.toLowerCase().includes(t) || l.ar.includes(term))
    .map(([type]) => type);
}
