import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { formatNumber, formatMoney } from "@/lib/format";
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

// Numeric product of a nullable price and a quantity, or null when no price.
const lineValue = (
  price: StockLevelRow["product"]["costPrice"],
  qty: StockLevelRow["quantity"],
) => (price == null ? null : Number(price.toString()) * Number(qty.toString()));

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
    },
    {
      id: "product",
      header: header("product"),
      cell: (row) => (
        <Link href={`/products/${row.product.id}`} className="font-medium hover:underline">
          {row.product.label}
        </Link>
      ),
    },
    {
      id: "category",
      header: header("category"),
      cell: (row) =>
        row.product.categories.length
          ? row.product.categories.map((c) => c.category.name).join(", ")
          : "—",
    },
    {
      id: "oemNumber",
      header: header("oemNumber"),
      cell: (row) => (
        <span className="font-mono text-xs">{row.product.oemNumber ?? "—"}</span>
      ),
    },
    {
      id: "manufacturer",
      header: header("manufacturer"),
      cell: (row) => row.product.manufacturer?.name ?? "—",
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
