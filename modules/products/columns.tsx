import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { formatMoney, decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { ProductListRow } from "./service";
import { ProductRowActions } from "./components/product-row-actions";

// Column labels reuse the dictionaries so headers stay in one place.
const header = (key: keyof typeof en.products.columns) => ({
  en: en.products.columns[key],
  ar: ar.products.columns[key],
});

export const productColumns: Column<ProductListRow>[] = [
  {
    id: "ref",
    header: header("ref"),
    sortable: true,
    cell: (row) => <span className="font-mono text-xs">{row.ref}</span>,
    exportValue: (row) => row.ref,
  },
  {
    id: "label",
    header: header("label"),
    sortable: true,
    cell: (row) => (
      <Link href={`/products/${row.id}`} className="font-medium hover:underline">
        {row.label}
      </Link>
    ),
    exportValue: (row) => row.label,
  },
  {
    id: "alternativeNumber",
    header: header("alternativeNumber"),
    cell: (row) => (
      <span className="font-mono text-xs">{row.alternativeNumber ?? "—"}</span>
    ),
    exportValue: (row) => row.alternativeNumber,
  },
  {
    id: "oemNumber",
    header: header("oemNumber"),
    cell: (row) => (
      <span className="font-mono text-xs">{row.oemNumber ?? "—"}</span>
    ),
    exportValue: (row) => row.oemNumber,
  },
  {
    id: "manufacturer",
    header: header("manufacturer"),
    cell: (row) => row.manufacturer?.name ?? "—",
    exportValue: (row) => row.manufacturer?.name ?? null,
  },
  {
    id: "carName",
    header: header("carName"),
    cell: (row) => row.carName ?? "—",
    exportValue: (row) => row.carName,
  },
  {
    id: "sellPrice",
    header: header("sellPrice"),
    sortable: true,
    align: "end",
    cell: (row, { locale }) => (
      <span className="whitespace-nowrap tabular-nums">
        {formatMoney(row.sellPrice, row.currency, locale)}
      </span>
    ),
    exportValue: (row) => decimalToNumber(row.sellPrice),
    exportFormat: "money",
  },
  {
    id: "retailPrice",
    header: header("retailPrice"),
    sortable: true,
    align: "end",
    cell: (row, { locale }) => (
      <span className="whitespace-nowrap tabular-nums">
        {formatMoney(row.retailPrice, row.currency, locale)}
      </span>
    ),
    exportValue: (row) => decimalToNumber(row.retailPrice),
    exportFormat: "money",
  },
  {
    id: "actions",
    header: header("actions"),
    align: "end",
    cell: (row) => <ProductRowActions id={row.id} status={row.status} />,
  },
];
