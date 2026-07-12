import { Users } from "lucide-react";
import type { ModuleNav } from "@/lib/navigation";

export const thirdPartiesNav: ModuleNav = {
  id: "third-parties",
  label: { en: "Third Parties", ar: "جهات التعامل" },
  icon: Users,
  href: "/third-parties",
  permission: "third-parties:read",
  pages: [
    {
      label: { en: "New Third Party", ar: "جهة جديدة" },
      href: "/third-parties/new",
      permission: "third-parties:create",
    },
    { label: { en: "All", ar: "الكل" }, href: "/third-parties" },
    {
      label: { en: "Customers", ar: "العملاء" },
      href: "/third-parties?type=customer",
    },
    {
      label: { en: "Vendors", ar: "الموردون" },
      href: "/third-parties?type=vendor",
    },
    {
      label: { en: "Archived", ar: "المؤرشفة" },
      href: "/third-parties?status=archived",
    },
  ],
};
