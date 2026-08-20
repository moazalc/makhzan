import { FileText } from "lucide-react";
import type { LocalizedLabel, ModuleNav } from "@/lib/navigation";

// One module for the whole documents area. The SALE and PURCHASE sides share the
// same tables (direction-stamped) and live under one /invoices root; the sidebar
// keeps them apart with section headings.
const ORDERS: LocalizedLabel = { en: "Sales orders", ar: "طلبات البيع" };
const INVOICES: LocalizedLabel = { en: "Customer invoices", ar: "فواتير العملاء" };
const PURCHASE_ORDERS: LocalizedLabel = { en: "Purchase orders", ar: "أوامر الشراء" };
const VENDOR_INVOICES: LocalizedLabel = { en: "Vendor invoices", ar: "فواتير الموردين" };

export const invoicesNav: ModuleNav = {
  id: "invoices",
  label: { en: "Invoices", ar: "الفواتير" },
  icon: FileText,
  href: "/invoices",
  permission: "invoices:read",
  pages: [
    // --- Sales: orders ---
    { label: { en: "Orders", ar: "الطلبات" }, href: "/invoices/orders", section: ORDERS },
    // Sits with the orders rather than with the invoices, because it is a way
    // of SELLING, not a way of reading the register — the counter clerk's whole
    // job is on this screen, and the invoice it writes is a by-product.
    {
      label: { en: "Counter sale", ar: "بيع نقدي" },
      href: "/invoices/counter",
      permission: "invoices:validate",
      section: ORDERS,
    },
    {
      label: { en: "New order", ar: "طلب جديد" },
      href: "/invoices/orders/new",
      permission: "invoices:create",
      section: ORDERS,
    },
    // --- Sales: invoices ---
    { label: { en: "All invoices", ar: "كل الفواتير" }, href: "/invoices", section: INVOICES },
    {
      label: { en: "Returns", ar: "المرتجعات" },
      href: "/invoices/credit-notes",
      section: INVOICES,
    },
    {
      label: { en: "Receive payment", ar: "تحصيل دفعة" },
      href: "/invoices/payments/new",
      permission: "invoices:update",
      section: INVOICES,
    },
    // --- Purchases: orders ---
    {
      label: { en: "Purchase orders", ar: "أوامر الشراء" },
      href: "/invoices/purchases/orders",
      section: PURCHASE_ORDERS,
    },
    {
      label: { en: "New purchase order", ar: "أمر شراء جديد" },
      href: "/invoices/purchases/orders/new",
      permission: "invoices:create",
      section: PURCHASE_ORDERS,
    },
    {
      label: { en: "Goods receipts", ar: "إذون الاستلام" },
      href: "/invoices/purchases/receipts",
      section: PURCHASE_ORDERS,
    },
    {
      // Phase 3.5 §3.5.8: landed costs were reachable only from inside a single
      // vendor bill, which made a shipment impossible to find months later.
      label: { en: "Landed costs", ar: "تكاليف الاستيراد" },
      href: "/invoices/purchases/landed-costs",
      section: PURCHASE_ORDERS,
    },
    // --- Purchases: vendor invoices ---
    {
      label: { en: "All invoices", ar: "كل الفواتير" },
      href: "/invoices/purchases",
      section: VENDOR_INVOICES,
    },
    {
      label: { en: "Returns", ar: "المرتجعات" },
      href: "/invoices/purchases/credit-notes",
      section: VENDOR_INVOICES,
    },
    {
      label: { en: "Pay vendor", ar: "دفع لمورد" },
      href: "/invoices/purchases/payments/new",
      permission: "invoices:update",
      section: VENDOR_INVOICES,
    },
  ],
};
