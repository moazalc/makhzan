import { LayoutDashboard } from "lucide-react";
import type { ModuleNav } from "@/lib/navigation";

export const dashboardNav: ModuleNav = {
  id: "dashboard",
  label: { en: "Dashboard", ar: "لوحة التحكم" },
  icon: LayoutDashboard,
  href: "/",
  permission: "dashboard:read",
  pages: [
    { label: { en: "Overview", ar: "نظرة عامة" }, href: "/" },
    { label: { en: "Settings", ar: "الإعدادات" }, href: "/settings" },
    {
      label: { en: "Roles & Access", ar: "الأدوار والصلاحيات" },
      href: "/settings/roles",
      permission: "roles:read",
    },
    {
      label: { en: "Users", ar: "المستخدمون" },
      href: "/settings/users",
      permission: "users:read",
    },
    {
      label: { en: "Company", ar: "الشركة" },
      href: "/settings/company",
      permission: "organization:read",
    },
  ],
};
