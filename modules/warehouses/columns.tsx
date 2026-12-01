import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { Badge } from "@/components/ui/badge";
import { countryName } from "@/lib/countries";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import { formatMoney } from "@/lib/format";
import type { WarehouseFigures, WarehouseListRow } from "./service";
import { WarehouseRowActions } from "./components/warehouse-row-actions";

const header = (key: keyof typeof en.warehouses.columns) => ({
  en: en.warehouses.columns[key],
  ar: ar.warehouses.columns[key],
});

const defaultLabel = { en: en.warehouses.default, ar: ar.warehouses.default };

/** A list row, plus its stock figures when the viewer may read stock. */
export type WarehouseTableRow = WarehouseListRow & {
  figures: WarehouseFigures | null;
  measureCurrency: string;
};

export const warehouseColumns: Column<WarehouseTableRow>[] = [
  {
    id: "ref",
    header: header("ref"),
    sortable: true,
    cell: (row) => <span className="font-mono text-xs">{row.ref}</span>,
  },
  {
    id: "name",
    header: header("name"),
    sortable: true,
    cell: (row, { locale }) => (
      <span className="inline-flex items-center gap-2">
        <Link
          href={`/products/warehouses/${row.id}`}
          className="font-medium hover:underline"
        >
          {row.name}
        </Link>
        {row.isDefault && (
          <Badge variant="secondary" className="text-[10px]">
            {defaultLabel[locale]}
          </Badge>
        )}
      </span>
    ),
  },
  {
    id: "city",
    header: header("city"),
    cell: (row, { locale }) =>
      row.city ?? (row.country ? countryName(row.country, locale) : "—"),
  },
  {
    id: "products",
    header: header("products"),
    align: "end",
    cell: (row) => (
      <span className="tabular-nums">{row._count.stockLevels}</span>
    ),
  },
  {
    id: "value",
    header: header("value"),
    align: "end",
    // So branches can be compared at a glance; a trailing * says some parts
    // had no cost and the figure is a floor, not the whole.
    cell: (row, { locale }) =>
      row.figures ? (
        <span className="tabular-nums">
          {formatMoney(row.figures.value, row.measureCurrency, locale)}
          {row.figures.uncosted > 0 && <span className="text-warning"> *</span>}
        </span>
      ) : (
        "—"
      ),
  },
  {
    id: "low",
    header: header("low"),
    align: "end",
    cell: (row) =>
      row.figures && row.figures.belowMin > 0 ? (
        <Link
          href={`/products/warehouses/${row.id}?state=low`}
          className="font-medium text-warning tabular-nums hover:underline"
        >
          {row.figures.belowMin}
        </Link>
      ) : (
        <span className="text-muted-foreground tabular-nums">{row.figures ? 0 : "—"}</span>
      ),
  },
  {
    id: "actions",
    header: header("actions"),
    align: "end",
    cell: (row) => <WarehouseRowActions id={row.id} status={row.status} />,
  },
];
