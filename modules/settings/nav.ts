import {
  ArrowLeftRight,
  Building2,
  DatabaseBackup,
  Hash,
  ScrollText,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import type { LocalizedLabel, ModuleNav } from "@/lib/navigation";

// Settings is a module like any other (architecture §5) — it just happens to be
// registered last so it sits at the end of the topbar. Before Phase 2 these
// pages existed but nothing linked to them: settings was absent from the
// registry and the user menu only pointed at /profile.
//
// Each page carries its own `permission`, so the sidebar self-filters AND the
// hub at /settings is generated from this same descriptor. One list, two
// renderings — a new settings page appears in both by adding one entry here.

const COMPANY: LocalizedLabel = { en: "Company", ar: "الشركة" };
const ACCESS: LocalizedLabel = { en: "Access", ar: "الصلاحيات" };
const SYSTEM: LocalizedLabel = { en: "System", ar: "النظام" };

export const settingsNav: ModuleNav = {
  id: "settings",
  label: { en: "Settings", ar: "الإعدادات" },
  icon: Settings,
  href: "/settings",
  // The hub itself is visible to everyone; it renders only the cards the user
  // can actually open, so an empty grid is the worst case, never a 403.
  permission: undefined,
  pages: [
    // --- Company ---
    {
      label: { en: "Company profile", ar: "بيانات الشركة" },
      description: {
        en: "Name, tax id and address.",
        ar: "الاسم والرقم الضريبي والعنوان.",
      },
      icon: Building2,
      href: "/settings/company",
      permission: "organization:read",
      section: COMPANY,
    },
    {
      label: { en: "Preferences", ar: "التفضيلات" },
      description: {
        en: "Documents, stock and cash policy, alerts and defaults.",
        ar: "المستندات وسياسة المخزون والنقد والتنبيهات والافتراضيات.",
      },
      icon: SlidersHorizontal,
      href: "/settings/preferences",
      permission: "settings:read",
      section: COMPANY,
    },
    {
      label: { en: "Exchange rates", ar: "أسعار الصرف" },
      description: {
        en: "The daily rate per currency against the base currency.",
        ar: "سعر الصرف اليومي لكل عملة مقابل العملة الأساسية.",
      },
      icon: ArrowLeftRight,
      href: "/settings/exchange-rates",
      permission: "settings:read",
      section: COMPANY,
    },
    {
      label: { en: "Document numbering", ar: "ترقيم المستندات" },
      description: {
        en: "Prefixes, padding and reset period for every document series.",
        ar: "البادئات والتنسيق ودورة إعادة الترقيم لكل سلسلة مستندات.",
      },
      icon: Hash,
      href: "/settings/numbering",
      permission: "settings:read",
      section: COMPANY,
    },
    // --- Access ---
    {
      label: { en: "Users", ar: "المستخدمون" },
      description: {
        en: "Accounts, role assignment and access.",
        ar: "الحسابات وإسناد الأدوار والوصول.",
      },
      icon: Users,
      href: "/settings/users",
      permission: "users:read",
      section: ACCESS,
    },
    {
      label: { en: "New user", ar: "مستخدم جديد" },
      href: "/settings/users/new",
      permission: "users:manage",
      section: ACCESS,
      hubHidden: true,
    },
    {
      label: { en: "Roles", ar: "الأدوار" },
      description: {
        en: "Permission sets users are assigned to.",
        ar: "مجموعات الصلاحيات التي تُسند للمستخدمين.",
      },
      icon: ShieldCheck,
      href: "/settings/roles",
      permission: "roles:read",
      section: ACCESS,
    },
    {
      label: { en: "New role", ar: "دور جديد" },
      href: "/settings/roles/new",
      permission: "roles:manage",
      section: ACCESS,
      hubHidden: true,
    },
    // --- System ---
    // Data import/export (/settings/import, /settings/export) land in Phase 3
    // and email/notifications (/settings/notifications) in Phase 5. They are
    // deliberately absent rather than linked-and-404ing.
    {
      label: { en: "Audit log", ar: "سجل التدقيق" },
      description: {
        en: "Every change, sign-in and denied attempt.",
        ar: "كل تعديل وتسجيل دخول ومحاولة مرفوضة.",
      },
      icon: ScrollText,
      href: "/settings/audit",
      permission: "audit:read",
      section: SYSTEM,
    },
    {
      label: { en: "Backups", ar: "النسخ الاحتياطية" },
      description: {
        en: "Nightly backups, their status, and a backup on demand.",
        ar: "النسخ الليلية وحالتها ونسخة عند الطلب.",
      },
      icon: DatabaseBackup,
      href: "/settings/backups",
      permission: "backups:read",
      section: SYSTEM,
    },
  ],
};
