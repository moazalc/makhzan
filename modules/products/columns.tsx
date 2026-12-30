import Link from "next/link";
import { ImageOff } from "lucide-react";
import type { Column } from "@/components/data-table/types";
import { worthInMain } from "@/lib/main-money";
import { MoneyPair } from "@/components/ui/money-pair";
import { decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { ProductRowWithStock } from "./service";
import { ProductRowActions } from "./components/product-row-actions";
import { AvailabilityCell } from "./components/availability-cell";

// Column labels reuse the dictionaries so headers stay in one place.
const header = (key: keyof typeof en.products.columns) => ({
  en: en.products.columns[key],
  ar: ar.products.columns[key],
});

export const productColumns: Column<ProductRowWithStock>[] = [
  {
    id: "photo",
    header: header("photo"),
    // Not sortable — there is nothing to sort a picture by — and carries NO
    // `exportValue` on purpose, which is how a column opts out of CSV/Excel
    // entirely (components/data-table/types.ts). A thumbnail is not something a
    // spreadsheet cell can hold, and an "exported" empty first column would
    // shift every heading a user reads.
    cell: (row) =>
      row.photo ? (
        // The THUMB variant, which is the whole reason it exists: at
        // twenty-five rows a page the full-size photos would be several
        // megabytes to fill a strip of 40px squares. `?v=thumb` falls back to
        // the full file server-side when a photo has no small copy, so this is
        // safe for photos that predate the feature.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/api/files/${row.photo.id}?v=thumb`}
          alt=""
          loading="lazy"
          decoding="async"
          width={40}
          height={40}
          className="size-10 rounded-md bg-muted object-cover ring-1 ring-foreground/10"
        />
      ) : (
        // A placeholder of exactly the same size, so a list where only some
        // products have photos still reads as a column rather than as ragged
        // rows. `aria-hidden`: "no photo" is not worth announcing on every row.
        <span
          aria-hidden
          className="flex size-10 items-center justify-center rounded-md bg-muted text-muted-foreground/50 ring-1 ring-foreground/10"
        >
          <ImageOff className="size-4" />
        </span>
      ),
  },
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
      <bdi dir="ltr" className="font-mono text-xs">{row.alternativeNumber ?? "—"}</bdi>
    ),
    exportValue: (row) => row.alternativeNumber,
  },
  {
    id: "oemNumber",
    header: header("oemNumber"),
    cell: (row) => (
      <bdi dir="ltr" className="font-mono text-xs">{row.oemNumber ?? "—"}</bdi>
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
    cell: (row, ctx) =>
      row.sellPrice ? (
        <MoneyPair
          amount={row.sellPrice}
          currency={row.currency}
          main={worthInMain(row.sellPrice, ctx.perMain[row.currency])}
          ctx={ctx}
        />
      ) : (
        "—"
      ),
    exportValue: (row) => decimalToNumber(row.sellPrice),
    exportFormat: "money",
  },
  {
    id: "retailPrice",
    header: header("retailPrice"),
    sortable: true,
    align: "end",
    cell: (row, ctx) =>
      row.retailPrice ? (
        <MoneyPair
          amount={row.retailPrice}
          currency={row.currency}
          main={worthInMain(row.retailPrice, ctx.perMain[row.currency])}
          ctx={ctx}
        />
      ) : (
        "—"
      ),
    exportValue: (row) => decimalToNumber(row.retailPrice),
    exportFormat: "money",
  },
  {
    // On hand minus what confirmed orders are holding, with the per-warehouse
    // breakdown behind the ⓘ — the same figure, and the same tooltip, the order
    // picker shows, so "available" cannot mean two things in one app.
    id: "available",
    header: header("available"),
    align: "end",
    sortable: true,
    cell: (row, { locale }) => (
      <AvailabilityCell
        availability={row.availability}
        unit={row.unit}
        locale={locale}
      />
    ),
    // No `exportValue` on purpose: the products export is the IMPORT TEMPLATE
    // (./export-columns.ts), and stock is not a product fact that goes back in.
  },
  {
    id: "actions",
    header: header("actions"),
    align: "end",
    cell: (row) => <ProductRowActions id={row.id} status={row.status} />,
  },
];
