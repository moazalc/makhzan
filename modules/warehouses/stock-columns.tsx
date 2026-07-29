import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { formatNumber, formatMoney, decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { StockLevelRow } from "./service";
import { StockRowActions } from "./components/stock-row-actions";

const header = (key: keyof typeof en.warehouses.stock.columns) => ({
  en: en.warehouses.stock.columns[key],
  ar: ar.warehouses.stock.columns[key],
});

const unitLabel = (unit: string, locale: "en" | "ar") =>
  ((locale === "ar" ? ar : en).products.unit as Record<string, string>)[unit] ?? "";

// Destination options for a row's "Transfer" action (the source is the row's
// own warehouse, filtered out in the dialog).
export type WarehousePickOption = { id: string; ref: string; name: string };

// Price × quantity, or null when the product has no such price. Multiplied as
// Decimals, not as floats: `Number(32.98) * Number(10)` is 329.79999999999995,
// which formatMoney hides but the spreadsheet export would print in full.
const lineValue = (
  price: StockLevelRow["product"]["costPrice"],
  qty: StockLevelRow["quantity"],
) => (price == null ? null : price.mul(qty));

export function stockColumns({
  warehouses,
}: {
  warehouses: WarehousePickOption[];
}): Column<StockLevelRow>[] {
  return [
    {
      id: "ref",
      header: header("ref"),
      cell: (row) => <span className="font-mono text-xs">{row.product.ref}</span>,
      exportValue: (row) => row.product.ref,
    },
    {
      id: "product",
      header: header("product"),
      cell: (row) => (
        <Link href={`/products/${row.product.id}`} className="font-medium hover:underline">
          {row.product.label}
        </Link>
      ),
      exportValue: (row) => row.product.label,
    },
    {
      id: "category",
      header: header("category"),
      cell: (row) =>
        row.product.categories.length
          ? row.product.categories.map((c) => c.category.name).join(", ")
          : "—",
      exportValue: (row) =>
        row.product.categories.map((c) => c.category.name).join(", "),
    },
    {
      id: "oemNumber",
      header: header("oemNumber"),
      cell: (row) => (
        <span className="font-mono text-xs">{row.product.oemNumber ?? "—"}</span>
      ),
      exportValue: (row) => row.product.oemNumber,
    },
    {
      id: "manufacturer",
      header: header("manufacturer"),
      cell: (row) => row.product.manufacturer?.name ?? "—",
      exportValue: (row) => row.product.manufacturer?.name ?? null,
    },
    {
      id: "quantity",
      header: header("quantity"),
      align: "end",
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap tabular-nums">
          {formatNumber(row.quantity, locale, { maximumFractionDigits: 3 })}{" "}
          <span className="text-xs text-muted-foreground">
            {unitLabel(row.product.unit, locale)}
          </span>
        </span>
      ),
      exportValue: (row) => decimalToNumber(row.quantity),
      exportFormat: "number",
    },
    {
      id: "costPrice",
      header: header("costPrice"),
      align: "end",
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap tabular-nums">
          {formatMoney(row.product.costPrice, row.product.currency, locale)}
        </span>
      ),
      exportValue: (row) => decimalToNumber(row.product.costPrice),
      exportFormat: "money",
    },
    {
      id: "totalCost",
      header: header("totalCost"),
      align: "end",
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap tabular-nums">
          {formatMoney(lineValue(row.product.costPrice, row.quantity), row.product.currency, locale)}
        </span>
      ),
      exportValue: (row) => decimalToNumber(lineValue(row.product.costPrice, row.quantity)),
      exportFormat: "money",
    },
    {
      id: "sellPrice",
      header: header("sellPrice"),
      align: "end",
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap tabular-nums">
          {formatMoney(row.product.sellPrice, row.product.currency, locale)}
        </span>
      ),
      exportValue: (row) => decimalToNumber(row.product.sellPrice),
      exportFormat: "money",
    },
    {
      id: "totalSell",
      header: header("totalSell"),
      align: "end",
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap tabular-nums">
          {formatMoney(lineValue(row.product.sellPrice, row.quantity), row.product.currency, locale)}
        </span>
      ),
      exportValue: (row) => decimalToNumber(lineValue(row.product.sellPrice, row.quantity)),
      exportFormat: "money",
    },
    {
      id: "actions",
      header: header("actions"),
      align: "end",
      cell: (row) => (
        <StockRowActions
          productId={row.product.id}
          warehouseId={row.warehouse.id}
          warehouseName={row.warehouse.name}
          productLabel={row.product.label}
          currentQty={formatNumber(row.quantity, "en", { maximumFractionDigits: 3 })}
          availableQty={row.quantity.toString()}
          warehouses={warehouses}
        />
      ),
    },
  ];
}
