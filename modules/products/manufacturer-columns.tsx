import Link from "next/link";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import { countryName } from "@/lib/countries";
import type { Column } from "@/components/data-table/types";
import type { ManufacturerListRow } from "./service";
import { DeleteOrMergeDialog, ManufacturerDialog } from "./components/catalog-dialogs";

const cols = { en: en.products.manufacturers.columns, ar: ar.products.manufacturers.columns };

/** A list row, plus where it may be merged into (every other make). */
export type ManufacturerTableRow = ManufacturerListRow & {
  mergeOptions: { id: string; label: string }[];
};

export const manufacturerColumns: Column<ManufacturerTableRow>[] = [
  {
    id: "name",
    header: { en: cols.en.name, ar: cols.ar.name },
    sortable: true,
    cell: (row) => (
      <span>
        <span className="font-medium">{row.name}</span>
        {row.nameEn && (
          <span className="ms-2 text-sm text-muted-foreground" dir="ltr">
            {row.nameEn}
          </span>
        )}
        {row.note && <span className="block text-sm text-muted-foreground">{row.note}</span>}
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
    // The count is a way in: these are the products, one click away.
    cell: (row) => (
      <Link
        href={`/products?manufacturer=${row.id}`}
        className="rounded px-2 py-0.5 tabular-nums hover:bg-muted"
      >
        {row._count.products}
      </Link>
    ),
  },
  {
    id: "actions",
    header: { en: cols.en.actions, ar: cols.ar.actions },
    align: "end",
    cell: (row) => (
      <div className="flex items-center justify-end">
        <ManufacturerDialog mode={{ kind: "edit" }} manufacturer={row} />
        <DeleteOrMergeDialog
          kind="manufacturer"
          id={row.id}
          name={row.name}
          products={row._count.products}
          mergeOptions={row.mergeOptions}
        />
      </div>
    ),
  },
];
