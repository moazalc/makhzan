import Link from "next/link";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { Column } from "@/components/data-table/types";
import { formatNumber, formatMoney, decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { ProductStockRow } from "./service";

const header = (key: keyof typeof en.products.tabs.stock.columns) => ({
  en: en.products.tabs.stock.columns[key],
  ar: ar.products.tabs.stock.columns[key],
});

const unitLabel = (unit: string, locale: "en" | "ar") =>
  ((locale === "ar" ? ar : en).products.unit as Record<string, string>)[unit] ?? "";

/**
 * The prices this tab values stock at. They belong to the PRODUCT, not to the
 * row — there is one company cost and one price list, so every warehouse row
 * carries the same three figures and only the totals differ. That is the whole
 * reason the table is worth reading.
 */
export type ProductPricing = {
  unit: string;
  /** Cost is a measurement, always in dollars. Null when no dollar cost is known. */
  costPriceMain: Prisma.Decimal | null;
  retailPrice: Prisma.Decimal | null;
  /** "Bulk" in the UI — the wholesale price carrying `bulkMarginPct`. */
  sellPrice: Prisma.Decimal | null;
  /**
   * Rate to multiply the list prices by, and the currency that makes them.
   * `priceRate` is 1 and `priceCurrency` the product's own when there is no
   * rate on file — with nothing honest to convert with, a price is shown as it
   * is listed rather than silently treated as base (see `stock.noRate`).
   */
  priceRate: Prisma.Decimal;
  priceCurrency: string;
};

// Price × quantity as Decimals, never floats: Number(32.98) * Number(10) is
// 329.79999999999995, which formatMoney hides and the spreadsheet prints.
const lineValue = (
  price: Prisma.Decimal | null,
  rate: Prisma.Decimal,
  qty: ProductStockRow["quantity"],
) => (price == null ? null : price.mul(rate).mul(qty));

// Cost is ALREADY base — it never meets the price rate. Its own helper, so the
// "why isn't the cost converted too" question has an answer where it is asked.
const costValue = (
  cost: Prisma.Decimal | null,
  qty: ProductStockRow["quantity"],
) => (cost == null ? null : cost.mul(qty));

const atRate = (price: Prisma.Decimal | null, rate: Prisma.Decimal) =>
  price == null ? null : price.mul(rate);

export function productStockColumns({
  measureCurrency,
  pricing,
}: {
  measureCurrency: string;
  pricing: ProductPricing;
}): Column<ProductStockRow>[] {
  const { priceRate, priceCurrency } = pricing;

  const money = (value: Prisma.Decimal | null, currency: string, locale: "en" | "ar") => (
    <span className="whitespace-nowrap tabular-nums">
      {formatMoney(value, currency, locale)}
    </span>
  );

  return [
    {
      id: "warehouse",
      header: header("warehouse"),
      sortable: true,
      cell: (row) => (
        <Link
          href={`/products/warehouses/${row.warehouse.id}`}
          className="font-medium hover:underline"
        >
          <span className="font-mono text-xs text-muted-foreground">
            {row.warehouse.ref}
          </span>{" "}
          {row.warehouse.name}
        </Link>
      ),
      exportValue: (row) => row.warehouse.name,
    },
    {
      id: "quantity",
      header: header("quantity"),
      align: "end",
      sortable: true,
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap tabular-nums">
          {formatNumber(row.quantity, locale, { maximumFractionDigits: 3 })}{" "}
          <span className="text-xs text-muted-foreground">
            {unitLabel(pricing.unit, locale)}
          </span>
        </span>
      ),
      exportValue: (row) => decimalToNumber(row.quantity),
      exportFormat: "number",
    },
    {
      id: "avgCost",
      header: header("avgCost"),
      align: "end",
      cell: (_row, { locale }) => money(pricing.costPriceMain, measureCurrency, locale),
      exportValue: () => decimalToNumber(pricing.costPriceMain),
      exportFormat: "money",
    },
    {
      id: "totalCost",
      header: header("totalCost"),
      align: "end",
      cell: (row, { locale }) =>
        money(costValue(pricing.costPriceMain, row.quantity), measureCurrency, locale),
      exportValue: (row) => decimalToNumber(costValue(pricing.costPriceMain, row.quantity)),
      exportFormat: "money",
    },
    {
      id: "retailPrice",
      header: header("retailPrice"),
      align: "end",
      cell: (_row, { locale }) =>
        money(atRate(pricing.retailPrice, priceRate), priceCurrency, locale),
      exportValue: () => decimalToNumber(atRate(pricing.retailPrice, priceRate)),
      exportFormat: "money",
    },
    {
      id: "totalRetail",
      header: header("totalRetail"),
      align: "end",
      cell: (row, { locale }) =>
        money(lineValue(pricing.retailPrice, priceRate, row.quantity), priceCurrency, locale),
      exportValue: (row) =>
        decimalToNumber(lineValue(pricing.retailPrice, priceRate, row.quantity)),
      exportFormat: "money",
    },
    {
      id: "bulkPrice",
      header: header("bulkPrice"),
      align: "end",
      cell: (_row, { locale }) =>
        money(atRate(pricing.sellPrice, priceRate), priceCurrency, locale),
      exportValue: () => decimalToNumber(atRate(pricing.sellPrice, priceRate)),
      exportFormat: "money",
    },
    {
      id: "totalBulk",
      header: header("totalBulk"),
      align: "end",
      cell: (row, { locale }) =>
        money(lineValue(pricing.sellPrice, priceRate, row.quantity), priceCurrency, locale),
      exportValue: (row) =>
        decimalToNumber(lineValue(pricing.sellPrice, priceRate, row.quantity)),
      exportFormat: "money",
    },
  ];
}
