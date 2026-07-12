import { Landmark } from "lucide-react";
import type { LocalizedLabel, ModuleNav } from "@/lib/navigation";

// Section headings for the contextual sidebar.
const ACCOUNTS: LocalizedLabel = { en: "Accounts", ar: "الحسابات" };
const MONEY: LocalizedLabel = { en: "Money", ar: "الحركة المالية" };

export const bankingNav: ModuleNav = {
  id: "banking",
  label: { en: "Banking", ar: "الحسابات المصرفية" },
  icon: Landmark,
  href: "/banking",
  permission: "banking:read",
  pages: [
    // --- Accounts ---
    {
      label: { en: "New Account", ar: "حساب جديد" },
      href: "/banking/new",
      permission: "banking:create",
      section: ACCOUNTS,
    },
    { label: { en: "All", ar: "الكل" }, href: "/banking", section: ACCOUNTS },
    {
      label: { en: "Archived", ar: "المؤرشفة" },
      href: "/banking?status=archived",
      section: ACCOUNTS,
    },
    // --- Money ---
    {
      label: { en: "Transfers", ar: "التحويلات" },
      href: "/banking/transfers",
      permission: "banking:transfer",
      section: MONEY,
    },
    {
      label: { en: "Expenses", ar: "المصروفات" },
      href: "/banking/expenses",
      permission: "expenses:manage",
      section: MONEY,
    },
    {
      label: { en: "Categories", ar: "الفئات" },
      href: "/banking/expenses/categories",
      permission: "expenses:manage",
      section: MONEY,
    },
    {
      label: { en: "Salaries", ar: "الرواتب" },
      href: "/banking/salaries",
      permission: "salaries:manage",
      section: MONEY,
    },
    {
      label: { en: "Loans", ar: "القروض" },
      href: "/banking/loans",
      permission: "loans:manage",
      section: MONEY,
    },
    {
      label: { en: "Credit (الآجل)", ar: "الآجل" },
      href: "/banking/credit",
      permission: "banking:read",
      section: MONEY,
    },
  ],
};
