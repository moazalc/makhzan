import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import { countryName } from "@/lib/countries";
import type { Column } from "@/components/data-table/types";
import type { ManufacturerListRow } from "./service";
import { ManufacturerRowActions } from "./components/manufacturer-row-actions";

const cols = { en: en.products.manufacturers.columns, ar: ar.products.manufacturers.columns };

export const manufacturerColumns: Column<ManufacturerListRow>[] = [
  {
    id: "name",
    header: { en: cols.en.name, ar: cols.ar.name },
    sortable: true,
    cell: (row) => (
      <span>
        {row.name}
        {row.nameEn && (
          <span className="ms-2 text-xs text-muted-foreground" dir="ltr">
            {row.nameEn}
          </span>
        )}
      </span>
    ),
  },
  {
    id: "country",
    header: { en: cols.en.country, ar: cols.ar.country },
    sortable: true,
    cell: (row, { locale }) => (
      <span className="text-muted-foreground">{countryName(row.country, locale)}</span>
    ),
  },
  {
    id: "products",
    header: { en: cols.en.products, ar: cols.ar.products },
    align: "end",
    cell: (row) => <span className="tabular-nums">{row._count.products}</span>,
  },
  {
    id: "actions",
    header: { en: cols.en.actions, ar: cols.ar.actions },
    align: "end",
    cell: (row) => <ManufacturerRowActions id={row.id} name={row.name} />,
  },
];
