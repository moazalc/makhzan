import type { FilterDef } from "@/components/data-table/filter-types";

// Filter chips for the third-parties list. These replace the old sidebar-only
// type/status navigation with in-table filters; the URL param names (`type`,
// `status`) are unchanged, so existing links keep working.
export const thirdPartyFilters: FilterDef[] = [
  {
    id: "type",
    type: "select",
    label: { en: "Role", ar: "الدور" },
    options: [
      { value: "customer", label: { en: "Customer", ar: "عميل" } },
      { value: "vendor", label: { en: "Vendor", ar: "مورّد" } },
    ],
  },
  {
    id: "status",
    type: "select",
    label: { en: "Status", ar: "الحالة" },
    options: [
      { value: "active", label: { en: "Active", ar: "نشط" } },
      { value: "archived", label: { en: "Archived", ar: "مؤرشف" } },
    ],
  },
];
