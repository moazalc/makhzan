import type { StockFilter } from "./availability";
import type {
  FilterDef,
  FilterOption,
} from "@/components/data-table/filter-types";

// Filter chips for the products list. Status/nature options mirror the product
// dictionaries; the category select is built per-request from the category tree.

const statusOptions: FilterOption[] = [
  { value: "active", label: { en: "Active", ar: "نشط" } },
  { value: "archived", label: { en: "Archived", ar: "مؤرشف" } },
];

const natureOptions: FilterOption[] = [
  { value: "OIL", label: { en: "Oil", ar: "زيت" } },
  { value: "GAS", label: { en: "Gas", ar: "غاز" } },
  { value: "RAW_MATERIAL", label: { en: "Raw material", ar: "مادة أولية" } },
  { value: "MANUFACTURED", label: { en: "Manufactured", ar: "منتجات مصنعة" } },
];

// By AVAILABLE quantity — the list's own column (on hand less reserved).
const stockOptions: FilterOption[] = [
  { value: "in", label: { en: "In stock", ar: "متوفر" } },
  { value: "out", label: { en: "Out of stock", ar: "غير متوفر" } },
  { value: "low", label: { en: "Low (below minimum)", ar: "منخفض (أقل من الحد الأدنى)" } },
  { value: "over", label: { en: "Over maximum", ar: "فوق الحد الأقصى" } },
];

export function productFilters(
  categories: { id: string; name: string; nameEn: string | null }[],
  manufacturers: { id: string; name: string; nameEn?: string | null }[] = [],
): FilterDef[] {
  return [
    {
      id: "category",
      type: "select",
      label: { en: "Category", ar: "الفئة" },
      options: categories.map((c) => ({
        value: c.id,
        label: { en: c.nameEn ?? c.name, ar: c.name },
      })),
    },
    // The manufacturers page links its product counts here.
    {
      id: "manufacturer",
      type: "select",
      label: { en: "Manufacturer", ar: "الشركة المصنعة" },
      options: manufacturers.map((m) => ({
        value: m.id,
        label: { en: m.nameEn ?? m.name, ar: m.name },
      })),
    },
    { id: "nature", type: "multi-select", label: { en: "Nature", ar: "النوع" }, options: natureOptions },
    { id: "status", type: "select", label: { en: "Status", ar: "الحالة" }, options: statusOptions },
    { id: "stock", type: "select", label: { en: "Stock", ar: "المخزون" }, options: stockOptions },
  ];
}

/** The Stock filter's value, or undefined — shared by the page and its export. */
export function stockFilterValue(value: string | undefined): StockFilter | undefined {
  return stockOptions.some((o) => o.value === value) ? (value as StockFilter) : undefined;
}
