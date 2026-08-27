import { Package } from "lucide-react";
import type { LocalizedLabel, ModuleNav } from "@/lib/navigation";

// Section headings for the contextual sidebar.
const PRODUCTS: LocalizedLabel = { en: "Products", ar: "المنتجات" };
const WAREHOUSES: LocalizedLabel = { en: "Warehouses", ar: "المخازن" };

export const productsNav: ModuleNav = {
  id: "products",
  label: { en: "Products", ar: "المنتجات" },
  icon: Package,
  href: "/products",
  permission: "products:read",
  pages: [
    // --- Products ---
    {
      label: { en: "New Product", ar: "منتج جديد" },
      href: "/products/new",
      permission: "products:create",
      section: PRODUCTS,
    },
    { label: { en: "All", ar: "الكل" }, href: "/products", section: PRODUCTS },
    {
      // Sits next to "New Product" because it IS the other way to create
      // products — the one a shop uses once, on its first day, and the one
      // that decides whether there is a second day.
      label: { en: "Import", ar: "استيراد" },
      href: "/products/import",
      permission: "data:import",
      section: PRODUCTS,
    },
    {
      label: { en: "Pricing", ar: "التسعير" },
      href: "/products/pricing",
      permission: "products:read",
      section: PRODUCTS,
    },
    {
      label: { en: "Categories", ar: "الفئات" },
      href: "/products/categories",
      permission: "product-categories:manage",
      section: PRODUCTS,
    },
    {
      label: { en: "Manufacturers", ar: "الشركات" },
      href: "/products/manufacturers",
      permission: "manufacturers:manage",
      section: PRODUCTS,
    },
    {
      label: { en: "Archived", ar: "المؤرشفة" },
      href: "/products?status=archived",
      section: PRODUCTS,
    },
    // --- Warehouses ---
    {
      label: { en: "All Warehouses", ar: "كل المخازن" },
      href: "/products/warehouses",
      permission: "warehouses:read",
      section: WAREHOUSES,
    },
    {
      label: { en: "New Transfer", ar: "تحويل جديد" },
      href: "/products/warehouses/transfers/new",
      permission: "stock:transfer",
      section: WAREHOUSES,
    },
    {
      label: { en: "Movements", ar: "الحركات" },
      href: "/products/warehouses/movements",
      permission: "stock:read",
      section: WAREHOUSES,
    },
    {
      label: { en: "Archived", ar: "المؤرشفة" },
      href: "/products/warehouses?status=archived",
      permission: "warehouses:read",
      section: WAREHOUSES,
    },
  ],
};
