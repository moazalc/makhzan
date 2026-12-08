import { BookOpen } from "lucide-react";
import type { ModuleNav } from "@/lib/navigation";

// Books Phase 3a: read-only screens over the journal.
export const booksNav: ModuleNav = {
  id: "books",
  label: { en: "Books", ar: "الدفاتر" },
  icon: BookOpen,
  href: "/books",
  permission: "books:read",
  pages: [
    { label: { en: "Journal", ar: "دفتر اليومية" }, href: "/books/journal", permission: "books:read" },
    { label: { en: "Accounts", ar: "الحسابات" }, href: "/books/accounts", permission: "books:read" },
    { label: { en: "Trial balance", ar: "ميزان المراجعة" }, href: "/books/trial-balance", permission: "books:read" },
    { label: { en: "Periods", ar: "الفترات" }, href: "/books/periods", permission: "books:read" },
  ],
};
