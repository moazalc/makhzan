import type {
  FilterDef,
  FilterOption,
} from "@/components/data-table/filter-types";

// Filter chips for the warehouses list and the stock-movements register.

const statusOptions: FilterOption[] = [
  { value: "active", label: { en: "Active", ar: "نشط" } },
  { value: "archived", label: { en: "Archived", ar: "مؤرشف" } },
];

const movementTypeOptions: FilterOption[] = [
  { value: "INITIAL", label: { en: "Opening", ar: "رصيد افتتاحي" } },
  { value: "PURCHASE_IN", label: { en: "Purchase", ar: "شراء" } },
  { value: "SALE_OUT", label: { en: "Sale", ar: "بيع" } },
  { value: "TRANSFER_IN", label: { en: "Transfer in", ar: "تحويل وارد" } },
  { value: "TRANSFER_OUT", label: { en: "Transfer out", ar: "تحويل صادر" } },
  { value: "SALE_RETURN_IN", label: { en: "Sale return", ar: "مرتجع بيع" } },
  { value: "PURCHASE_RETURN_OUT", label: { en: "Purchase return", ar: "مرتجع شراء" } },
  { value: "ADJUSTMENT", label: { en: "Adjustment", ar: "تسوية" } },
];

export const warehouseFilters: FilterDef[] = [
  { id: "status", type: "select", label: { en: "Status", ar: "الحالة" }, options: statusOptions },
];

// Warehouse options are dynamic, so the movement filters are built per-request.
export function movementFilters(
  warehouses: { id: string; name: string; nameEn?: string | null }[],
): FilterDef[] {
  return [
    { id: "type", type: "multi-select", label: { en: "Type", ar: "النوع" }, options: movementTypeOptions },
    {
      id: "warehouseId",
      type: "select",
      label: { en: "Warehouse", ar: "المستودع" },
      options: warehouses.map((w) => ({
        value: w.id,
        label: { en: w.nameEn ?? w.name, ar: w.name },
      })),
    },
    { id: "date", type: "date-range", label: { en: "Date", ar: "التاريخ" } },
  ];
}
