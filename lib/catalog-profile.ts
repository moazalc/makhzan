import type { Locale } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/dictionaries/en";

// ---------------------------------------------------------------------------
// The catalogue profile (AppSettings.catalogProfile).
//
// The Products module was built for an auto-parts business, so a handful of its
// fields speak car: "OEM", "Car name", "Front / Rear", "Right / Left", and a
// "Nature" of oil/gas. A GENERAL install (electronics, a PC shop, anything that
// isn't cars) keeps the same columns but reads them differently:
//
//   oemNumber          OEM                 -> Part / model no. (MPN)
//   carName            Car name            -> Compatible with   ("fits a Latitude 5420")
//   alternativeNumber  Alternative number  -> Alternative code
//   boxType            Box type            -> Storage bin
//   position, side, nature                 -> hidden (see `showsVehicleFields`)
//
// Relabelling happens ONCE, here, over the dictionary getDictionary() returns —
// which is what every server page and (via the root layout) every client
// component reads. The few DataTable columns that read the raw dictionaries
// for their headers go through `withCatalogHeaders`. The install's profile is
// read by catalogProfile() in lib/preferences.ts; this file stays pure so the
// client-side settings schema can import it.
//
// The data is untouched either way: switching profile is a display change, and
// AUTOMOTIVE (the default) is byte-for-byte the dictionary as written.
// ---------------------------------------------------------------------------

export const CATALOG_PROFILES = ["AUTOMOTIVE", "GENERAL"] as const;
export type CatalogProfile = (typeof CATALOG_PROFILES)[number];
export const DEFAULT_CATALOG_PROFILE: CatalogProfile = "AUTOMOTIVE";

export function isCatalogProfile(value: unknown): value is CatalogProfile {
  return typeof value === "string" && (CATALOG_PROFILES as readonly string[]).includes(value);
}

/** Front/Rear, Right/Left and the oil/gas "Nature" only mean something for car parts. */
export function showsVehicleFields(profile: CatalogProfile): boolean {
  return profile === "AUTOMOTIVE";
}

// The GENERAL wording, short (table headers) and long (form fields).
const GENERAL = {
  en: {
    altShort: "Alt. code",
    altLong: "Alternative code",
    partShort: "Part no.",
    partLong: "Part / model no. (MPN)",
    fitsShort: "Fits",
    fitsLong: "Compatible with",
    bin: "Storage bin",
    section: "Compatibility & storage",
    search: "Search by name, ref or part no.…",
    searchAlt: "Search by name, ref, part no. or alternative code…",
  },
  ar: {
    altShort: "الرمز البديل",
    altLong: "الرمز البديل",
    partShort: "رقم القطعة",
    partLong: "رقم القطعة / الموديل",
    fitsShort: "متوافق مع",
    fitsLong: "متوافق مع",
    bin: "صندوق التخزين",
    section: "التوافق والتخزين",
    search: "ابحث بالاسم أو المرجع أو رقم القطعة…",
    searchAlt: "ابحث بالاسم أو المرجع أو رقم القطعة أو الرمز البديل…",
  },
} as const;

/**
 * The dictionary as this install should read it. AUTOMOTIVE returns the
 * dictionary itself; GENERAL returns a copy with the product-field labels
 * swapped (only the objects on the changed paths are copied).
 */
export function applyCatalogProfile(
  dict: Dictionary,
  locale: Locale,
  profile: CatalogProfile,
): Dictionary {
  if (profile === "AUTOMOTIVE") return dict;
  const g = GENERAL[locale];
  return {
    ...dict,
    products: {
      ...dict.products,
      columns: {
        ...dict.products.columns,
        alternativeNumber: g.altShort,
        oemNumber: g.partShort,
        carName: g.fitsShort,
      },
      overview: { ...dict.products.overview, alt: g.altShort, oem: g.partShort },
      sections: { ...dict.products.sections, vehicle: g.section },
      pricing: { ...dict.products.pricing, searchPlaceholder: g.searchAlt },
      fields: {
        ...dict.products.fields,
        alternativeNumber: g.altLong,
        oemNumber: g.partLong,
        carName: g.fitsLong,
        boxType: g.bin,
      },
    },
    warehouses: {
      ...dict.warehouses,
      countSheet: {
        ...dict.warehouses.countSheet,
        cols: { ...dict.warehouses.countSheet.cols, alternativeNumber: g.altShort, oemNumber: g.partShort },
      },
      reorderReport: {
        ...dict.warehouses.reorderReport,
        cols: { ...dict.warehouses.reorderReport.cols, alternativeNumber: g.altShort, oemNumber: g.partShort },
      },
      stock: {
        ...dict.warehouses.stock,
        columns: { ...dict.warehouses.stock.columns, oemNumber: g.partShort },
      },
    },
    purchases: {
      ...dict.purchases,
      form: { ...dict.purchases.form, searchPlaceholder: g.search },
      invoiceDetail: {
        ...dict.purchases.invoiceDetail,
        cols: {
          ...dict.purchases.invoiceDetail.cols,
          altNumber: g.altShort,
          oem: g.partShort,
          car: g.fitsShort,
        },
      },
    },
    invoices: {
      ...dict.invoices,
      sale: { ...dict.invoices.sale, alt: g.altShort },
      form: { ...dict.invoices.form, searchPlaceholder: g.search },
    },
  };
}

// DataTable column ids that carry one of the relabelled fields. Ids differ by
// table (the purchase-line table predates the product one), hence the aliases.
const HEADER_BY_COLUMN_ID: Record<string, "alt" | "part" | "fits"> = {
  alternativeNumber: "alt",
  altNumber: "alt",
  oemNumber: "part",
  oem: "part",
  carName: "fits",
  car: "fits",
};

/**
 * For the column sets whose headers are read straight from the bilingual
 * dictionaries (modules/products/columns.tsx and friends) rather than through
 * getDictionary(): relabel the product-field headers for a GENERAL install.
 */
export function withCatalogHeaders<C extends { id: string; header: Record<Locale, string> }>(
  columns: C[],
  profile: CatalogProfile,
): C[] {
  if (profile === "AUTOMOTIVE") return columns;
  return columns.map((col) => {
    const kind = HEADER_BY_COLUMN_ID[col.id];
    if (!kind) return col;
    const pick = (locale: Locale) =>
      kind === "alt"
        ? GENERAL[locale].altShort
        : kind === "part"
          ? GENERAL[locale].partShort
          : GENERAL[locale].fitsShort;
    return { ...col, header: { en: pick("en"), ar: pick("ar") } };
  });
}

// The import/export field catalogue (modules/products/import.ts) under GENERAL.
// Headers match the form's long labels; aliases are REPLACED, not added to,
// because the car-parts aliases collide with the new wording ("part no" means
// the alternative number there, and "model" the car).
const GENERAL_FIELDS: Record<
  string,
  { header: Record<Locale, string>; help: Record<Locale, string>; example?: string; aliases: string[] }
> = {
  alternativeNumber: {
    header: { en: GENERAL.en.altLong, ar: GENERAL.ar.altLong },
    help: { en: "Any other code this item is known by (e.g. a shop code).", ar: "أي رمز آخر يُعرف به الصنف (مثل رمز المحل)." },
    example: "LT-0042",
    aliases: ["alt code", "alternative code", "alternative", "alt no", "الرمز البديل", "البديل"],
  },
  oemNumber: {
    header: { en: GENERAL.en.partLong, ar: GENERAL.ar.partLong },
    help: { en: "The manufacturer's part or model number (MPN).", ar: "رقم القطعة أو الموديل من الشركة المصنعة." },
    example: "85B71EA",
    aliases: ["mpn", "part no", "part number", "part#", "pn", "model", "model no", "model number", "oem", "رقم القطعة", "رقم الموديل", "الموديل"],
  },
  carName: {
    header: { en: GENERAL.en.fitsLong, ar: GENERAL.ar.fitsLong },
    help: { en: "Which devices this item fits.", ar: "الأجهزة التي يناسبها هذا الصنف." },
    example: "Dell Latitude 5420, HP ProBook 450 G8",
    aliases: ["compatible with", "compatibility", "fits", "متوافق مع", "التوافق", "يناسب"],
  },
  boxType: {
    header: { en: GENERAL.en.bin, ar: GENERAL.ar.bin },
    help: { en: "The storage bin, A to Z.", ar: "صندوق التخزين، من A إلى Z." },
    aliases: ["bin", "storage bin", "box", "shelf", "location", "الرف", "الموقع", "الصندوق"],
  },
};

const VEHICLE_ONLY_FIELDS = new Set(["nature", "position", "side"]);

/**
 * The product import/export fields as this install reads them: GENERAL
 * relabels the car-worded fields and drops the car-only ones, so the template a
 * shop downloads — and the export it re-imports — never mentions a vehicle.
 */
export function withCatalogFields<
  F extends { key: string; header: Record<Locale, string>; help: Record<Locale, string>; example?: string; aliases: string[] },
>(fields: F[], profile: CatalogProfile): F[] {
  if (profile === "AUTOMOTIVE") return fields;
  return fields
    .filter((field) => !VEHICLE_ONLY_FIELDS.has(field.key))
    .map((field) => {
      const text = GENERAL_FIELDS[field.key];
      return text ? { ...field, ...text, example: text.example ?? field.example } : field;
    });
}
