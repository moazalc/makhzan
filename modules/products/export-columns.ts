import type { CellContext, Column, ExportCellFormat } from "@/components/data-table/types";
import type { Locale } from "@/lib/i18n/config";
import { decimalToNumber } from "@/lib/format";
import type { FieldFormat } from "@/lib/import/fields";
import { productImportFields } from "./import";
import { withCatalogFields, type CatalogProfile } from "@/lib/catalog-profile";
import type { ProductListRow } from "./service";

// ---------------------------------------------------------------------------
// Products, exported AS THE IMPORT TEMPLATE.
//
// The export used to be the product LIST's columns — what is on screen, which
// is the right answer for every other resource here. Products are the one that
// also goes back in: a shop exports its catalogue, edits it in Excel, and
// re-imports it. A file whose headers are the screen's headers cannot do that,
// so this one is built from `productImportFields` instead — same columns, same
// order, same header text as the template download, which is what makes the
// round trip work without a mapping step.
//
// The two opening-stock columns are deliberately absent. They are not product
// facts, they are a ONE-TIME movement recorded when a product is first created
// (D56/D60), and re-importing them against products that already exist would
// count the same stock twice. A file that cannot say it is fine.
// ---------------------------------------------------------------------------

export type ProductExportRow = ProductListRow & {
  /** Resolved alongside the page, since the list query does not join them. */
  categoryNames: string[];
};

const OPENING_STOCK = new Set(["quantity", "unitCost"]);

const FORMATS: Record<FieldFormat, ExportCellFormat> = {
  text: "text",
  number: "number",
  money: "money",
  boolean: "boolean",
  enum: "text",
};

type Value = string | number | boolean | Date | null;
type Extract = (row: ProductExportRow, ctx: CellContext) => Value;

const BY_KEY = new Map(productImportFields.map((field) => [field.key, field]));

/**
 * An enum column's stored value as the word the TEMPLATE would show — which is
 * the one the importer reads back. Writing "OIL" instead of "Oil" would still
 * import (the aliases are generous), but it would not match the dropdown, and a
 * cell that fails its own sheet's validation is a file people distrust.
 */
function label(key: string, value: string | null | undefined, locale: Locale): Value {
  if (!value) return null;
  const option = BY_KEY.get(key)?.options?.find((entry) => entry.value === value);
  return option ? option.label[locale] : value;
}

const number = (value: Parameters<typeof decimalToNumber>[0]): Value =>
  decimalToNumber(value);

const EXTRACTORS: Record<string, Extract> = {
  ref: (row) => row.ref,
  label: (row) => row.label,
  labelEn: (row) => row.labelEn,
  description: (row) => row.description,

  alternativeNumber: (row) => row.alternativeNumber,
  oemNumber: (row) => row.oemNumber,
  barcode: (row) => row.barcode,

  manufacturerName: (row) => row.manufacturer?.name ?? null,
  // The separator the importer splits on, and the one the template's own
  // example uses.
  categoryNames: (row) => (row.categoryNames.length ? row.categoryNames.join(", ") : null),
  nature: (row, ctx) => label("nature", row.nature, ctx.locale),
  // Stored as ISO alpha-2, which `toCountry` accepts as-is in either language.
  country: (row) => row.country,

  currency: (row) => row.currency,
  sellPrice: (row) => number(row.sellPrice),
  retailPrice: (row) => number(row.retailPrice),
  costPriceBase: (row) => number(row.costPriceBase),
  bulkMarginPct: (row) => number(row.bulkMarginPct),
  retailMarginPct: (row) => number(row.retailMarginPct),
  taxRate: (row) => number(row.taxRate),
  priceLocked: (row) => row.priceLocked,

  forSale: (row) => row.forSale,
  forPurchase: (row) => row.forPurchase,

  unit: (row, ctx) => label("unit", row.unit, ctx.locale),
  minStock: (row) => number(row.minStock),
  maxStock: (row) => number(row.maxStock),

  size: (row) => number(row.size),
  sizeUnit: (row, ctx) => label("sizeUnit", row.sizeUnit, ctx.locale),
  volume: (row) => number(row.volume),
  volumeUnit: (row, ctx) => label("volumeUnit", row.volumeUnit, ctx.locale),
  weight: (row) => number(row.weight),
  weightUnit: (row, ctx) => label("weightUnit", row.weightUnit, ctx.locale),
  area: (row) => number(row.area),
  areaUnit: (row, ctx) => label("areaUnit", row.areaUnit, ctx.locale),

  carName: (row) => row.carName,
  position: (row, ctx) => label("position", row.position, ctx.locale),
  side: (row, ctx) => label("side", row.side, ctx.locale),
  boxType: (row, ctx) => label("boxType", row.boxType, ctx.locale),

  notePublic: (row) => row.notePublic,
  notePrivate: (row) => row.notePrivate,
};

/**
 * The template's columns, in the template's order. Built by walking the import
 * registry rather than by listing them here, so a field added to the import
 * appears in the export too — and a field added WITHOUT a value to write for it
 * fails loudly instead of silently leaving a column out of the round trip.
 */
export const productTemplateColumns = (profile: CatalogProfile = "AUTOMOTIVE"): Column<ProductExportRow>[] =>
  withCatalogFields(productImportFields, profile)
  .filter((field) => !OPENING_STOCK.has(field.key))
  .map((field) => {
    const exportValue = EXTRACTORS[field.key];
    if (!exportValue) {
      throw new Error(
        `No export value for import field "${field.key}" — add one to modules/products/export-columns.ts`,
      );
    }
    return {
      id: field.key,
      header: field.header,
      // Never rendered: only the export registry holds these.
      cell: () => null,
      exportValue,
      exportFormat: FORMATS[field.format],
    };
  });
