import { Landmark } from "lucide-react";
import type { LocalizedLabel, ModuleNav } from "@/lib/navigation";

// Section headings for the contextual sidebar.
const ACCOUNTS: LocalizedLabel = { en: "Accounts", ar: "الحسابات" };
const TRANSACTIONS: LocalizedLabel = { en: "Transactions", ar: "المعاملات" };
const EXPENSES: LocalizedLabel = { en: "Expenses", ar: "المصروفات" };
const PAYROLL: LocalizedLabel = { en: "Payroll", ar: "الرواتب" };
const CREDIT: LocalizedLabel = { en: "Credit & Loans", ar: "الآجل والقروض" };

export const bankingNav: ModuleNav = {
  id: "banking",
  label: { en: "Banking", ar: "الحسابات المصرفية" },
  icon: Landmark,
  href: "/banking",
  permission: "banking:read",
  pages: [
    // --- Accounts ---
    { label: { en: "All accounts", ar: "كل الحسابات" }, href: "/banking", section: ACCOUNTS },
    {
      label: { en: "New account", ar: "حساب جديد" },
      href: "/banking/new",
      permission: "banking:create",
      section: ACCOUNTS,
    },
    {
      label: { en: "Archived", ar: "المؤرشفة" },
      href: "/banking?status=archived",
      section: ACCOUNTS,
    },
    // --- Transactions ---
    {
      label: { en: "Transfers", ar: "التحويلات" },
      href: "/banking/transfers",
      permission: "banking:transfer",
      section: TRANSACTIONS,
    },
    // --- Expenses ---
    {
      label: { en: "Misc. Expenses", ar: "مصروفات متنوعة" },
      href: "/banking/expenses",
      permission: "expenses:manage",
      section: EXPENSES,
    },
    {
      label: { en: "Categories", ar: "الفئات" },
      href: "/banking/expenses/categories",
      permission: "expenses:manage",
      section: EXPENSES,
    },
    // --- Payroll ---
    {
      label: { en: "Employees", ar: "الموظفون" },
      href: "/banking/employees",
      permission: "salaries:manage",
      section: PAYROLL,
    },
    {
      label: { en: "Payslips", ar: "كشوف الرواتب" },
      href: "/banking/payslips",
      permission: "salaries:manage",
      section: PAYROLL,
    },
    // --- Credit & Loans ---
    {
      label: { en: "Loans", ar: "القروض" },
      href: "/banking/loans",
      permission: "loans:manage",
      section: CREDIT,
    },
    {
      label: { en: "Credit (الآجل)", ar: "الآجل" },
      href: "/banking/credit",
      permission: "banking:read",
      section: CREDIT,
    },
    {
      // Reading is banking:read like the rest of the الآجل ledger; only
      // recording one needs banking:settle, which the page gates itself.
      label: { en: "Party settlements", ar: "التسويات بين الأطراف" },
      href: "/banking/settlements",
      permission: "banking:read",
      section: CREDIT,
    },
  ],
};
