import type { Column } from "@/components/data-table/types";
import { decimalToNumber, formatMoney, formatNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { InventoryExtra, InventoryRow } from "./reports";
import type { ReportParams } from "@/modules/reports/types";

const header = (key: keyof typeof en.reports.inventory.columns) => ({
  en: en.reports.inventory.columns[key],
  ar: ar.reports.inventory.columns[key],
});

const never = { en: en.reports.inventory.never, ar: ar.reports.inventory.never };

export function inventoryColumns(
  params: ReportParams<InventoryExtra>,
  measureCurrency: string,
): Column<InventoryRow>[] {
  const columns: Column<InventoryRow>[] = [
    {
      id: "label",
      header: params.dimension?.label ?? header("label"),
      cell: (row) => row.label,
      exportValue: (row) => row.label,
    },
    {
      id: "quantity",
      header: header("quantity"),
      align: "end",
      cell: (row, { locale }) => formatNumber(row.quantity, locale, { maximumFractionDigits: 3 }),
      exportValue: (row) => decimalToNumber(row.quantity),
      exportFormat: "number",
    },
    {
      id: "valueMain",
      header: header("value"),
      align: "end",
      // A dash, never a zero. An unknown cost is not a free product, and a
      // zero here is how a business concludes it is holding nothing.
      cell: (row, { locale }) =>
        row.valueMain === null ? "—" : formatMoney(row.valueMain, measureCurrency, locale),
      exportValue: (row) => decimalToNumber(row.valueMain),
      exportFormat: "money",
    },
  ];

  if (params.extra.lens === "dead") {
    columns.push({
      id: "daysSinceSale",
      header: header("daysSinceSale"),
      align: "end",
      // "Never sold" is not a very large number of days — it is a different
      // fact, and the most actionable one on the report.
      cell: (row, { locale }) =>
        row.daysSinceSale === null ? never[locale] : formatNumber(row.daysSinceSale, locale),
      exportValue: (row) => row.daysSinceSale,
      exportFormat: "number",
    });
  }

  columns.push({
    id: "products",
    header: header("products"),
    align: "end",
    cell: (row, { locale }) => formatNumber(row.products, locale),
    exportValue: (row) => row.products,
    exportFormat: "number",
  });

  return columns;
}
