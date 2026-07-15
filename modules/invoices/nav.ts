import { FileText } from "lucide-react";
import type { LocalizedLabel, ModuleNav } from "@/lib/navigation";

// Section headings for the contextual sidebar.
const ORDERS: LocalizedLabel = { en: "Orders", ar: "الطلبات" };
const INVOICES: LocalizedLabel = { en: "Invoices", ar: "الفواتير" };

export const invoicesNav: ModuleNav = {
  id: "invoices",
  label: { en: "Invoices", ar: "الفواتير" },
  icon: FileText,
  href: "/invoices",
  permission: "invoices:read",
  pages: [
    // --- Orders ---
    { label: { en: "Orders", ar: "الطلبات" }, href: "/invoices/orders", section: ORDERS },
    {
      label: { en: "New Order", ar: "طلب جديد" },
      href: "/invoices/orders/new",
      permission: "invoices:create",
      section: ORDERS,
    },
    // --- Invoices ---
    { label: { en: "All Invoices", ar: "كل الفواتير" }, href: "/invoices", section: INVOICES },
  ],
};
