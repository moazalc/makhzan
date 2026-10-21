import { z } from "zod";
import { CURRENCY_CODES, DEFAULT_CURRENCY } from "@/lib/currencies";

// Single source of truth for product validation, imported by the Server Action
// (authoritative) and available to the client form. Error messages are short
// CODES the UI maps to localized strings (see products.errors). Also exports the
// enum value lists so the form's dropdowns and the schema never drift.

// Trim, and treat empty strings as "not provided".
const text = z
  .string()
  .trim()
  .transform((v) => (v === "" ? undefined : v));

// A numeric string (non-negative decimal). Empty → undefined; otherwise it must
// look like a number. Stored/persisted as a string (Prisma accepts it for Decimal).
const numeric = text.optional().pipe(
  z
    .string()
    .regex(/^\d+(\.\d+)?$/, { message: "INVALID_NUMBER" })
    .optional(),
);

// Optional enum: empty select → undefined; otherwise must be one of `values`.
function enumOpt<const T extends readonly [string, ...string[]]>(values: T) {
  return text.optional().pipe(z.enum(values).optional());
}

export const PRODUCT_UNITS = ["PIECE", "SET", "KG", "BTL"] as const;
export const PRODUCT_NATURES = [
  "OIL",
  "GAS",
  "RAW_MATERIAL",
  "MANUFACTURED",
] as const;
export const LENGTH_UNITS = ["MM", "CM", "M", "FOOT", "INCH"] as const;
export const VOLUME_UNITS = ["MM3", "CM3", "M3", "L"] as const;
export const WEIGHT_UNITS = ["GRAM", "KG", "TON"] as const;
export const AREA_UNITS = ["MM2", "CM2", "M2"] as const;
export const MOUNT_POSITIONS = ["FRONT", "REAR"] as const;
export const MOUNT_SIDES = ["RIGHT", "LEFT"] as const;
export const BOX_TYPES = Array.from({ length: 26 }, (_, i) =>
  String.fromCharCode(65 + i),
) as unknown as readonly [string, ...string[]];

/**
 * A margin percentage from the form: optional, signed, up to three decimals.
 *
 * Looser than the `numeric` money fields on purpose — a margin is a markup
 * OVER cost, so it may exceed 100 (three times cost is 200%) and may be
 * negative (clearing dead stock below cost). Empty means "no policy of its
 * own", which falls back to the app default rather than to zero.
 */
const marginPct = z
  .string()
  .trim()
  .transform((v) => (v === "" ? undefined : v))
  .refine((v) => v === undefined || /^-?\d{1,3}(\.\d{1,3})?$/.test(v), "INVALID_NUMBER");

export const productInputSchema = z
  .object({
    // ref is optional: empty → auto-generated; a value is used as-is (unique).
    ref: text.optional(),
    label: text.optional(), // this or labelEn is required — checked below
    labelEn: text.optional(),
    description: text.optional(),
    alternativeNumber: text.optional(),
    oemNumber: text.optional(),
    barcode: text.optional(),
    forSale: z.boolean(),
    forPurchase: z.boolean(),
    nature: enumOpt(PRODUCT_NATURES),
    manufacturerId: text.optional(),
    country: text.optional(),
    currency: z.enum(CURRENCY_CODES),
    sellPrice: numeric,
    retailPrice: numeric,
    costPriceBase: numeric,
    // Margins may be negative (clearing stock under cost) and may exceed 100
    // (a markup OVER cost, not a share of the price), so they cannot reuse the
    // `numeric` used for money.
    bulkMarginPct: marginPct,
    retailMarginPct: marginPct,
    priceLocked: z.boolean(),
    taxRate: numeric,
    unit: z.enum(PRODUCT_UNITS),
    minStock: numeric,
    maxStock: numeric,
    size: numeric,
    sizeUnit: enumOpt(LENGTH_UNITS),
    volume: numeric,
    volumeUnit: enumOpt(VOLUME_UNITS),
    weight: numeric,
    weightUnit: enumOpt(WEIGHT_UNITS),
    area: numeric,
    areaUnit: enumOpt(AREA_UNITS),
    carName: text.optional(),
    position: enumOpt(MOUNT_POSITIONS),
    side: enumOpt(MOUNT_SIDES),
    boxType: enumOpt(BOX_TYPES),
    notePublic: text.optional(),
    notePrivate: text.optional(),
    categoryIds: z.array(z.string()).default([]),
  })
  // A name in EITHER language. Requiring the Arabic one specifically made people
  // type "1" into it for English-only parts, and "1" is what every list showed.
  // An English-only product carries its English name as `label` too.
  .superRefine((data, ctx) => {
    if (!data.label && !data.labelEn) {
      ctx.addIssue({ code: "custom", path: ["label"], message: "REQUIRED" });
    }
  })
  .transform((data) => ({ ...data, label: data.label ?? data.labelEn }));

export type ProductInput = z.infer<typeof productInputSchema>;

/** Read a product submission out of FormData into the schema's input shape. */
export function productFormToRaw(formData: FormData) {
  const str = (key: string) => (formData.get(key) as string | null) ?? "";
  // A ref left equal to the suggested value means the user accepted the
  // pre-filled suggestion rather than typing their own — treat it as unset
  // so the service consumes the sequence instead of reusing the same
  // peeked string forever.
  const ref = str("ref").trim();
  const refSuggested = str("refSuggested").trim();
  return {
    ref: ref && ref === refSuggested ? "" : ref,
    label: str("label"),
    labelEn: str("labelEn"),
    description: str("description"),
    alternativeNumber: str("alternativeNumber"),
    oemNumber: str("oemNumber"),
    barcode: str("barcode"),
    forSale: formData.get("forSale") === "on",
    forPurchase: formData.get("forPurchase") === "on",
    nature: str("nature"),
    manufacturerId: str("manufacturerId"),
    country: str("country"),
    currency: str("currency") || DEFAULT_CURRENCY,
    sellPrice: str("sellPrice"),
    retailPrice: str("retailPrice"),
    costPriceBase: str("costPriceBase"),
    bulkMarginPct: str("bulkMarginPct"),
    retailMarginPct: str("retailMarginPct"),
    priceLocked: formData.get("priceLocked") === "on",
    taxRate: str("taxRate"),
    unit: str("unit") || "PIECE",
    minStock: str("minStock"),
    maxStock: str("maxStock"),
    size: str("size"),
    sizeUnit: str("sizeUnit"),
    volume: str("volume"),
    volumeUnit: str("volumeUnit"),
    weight: str("weight"),
    weightUnit: str("weightUnit"),
    area: str("area"),
    areaUnit: str("areaUnit"),
    carName: str("carName"),
    position: str("position"),
    side: str("side"),
    boxType: str("boxType"),
    notePublic: str("notePublic"),
    notePrivate: str("notePrivate"),
    categoryIds: formData.getAll("categoryIds").map(String).filter(Boolean),
  };
}

// --- Category & Manufacturer (small management CRUD) ------------------------

export const categoryInputSchema = z.object({
  name: text.optional(),
  nameEn: text.optional(),
  parentId: text.optional(),
});
export type CategoryInput = z.infer<typeof categoryInputSchema>;

export const manufacturerInputSchema = z.object({
  name: text.optional(),
  nameEn: text.optional(),
  country: text.optional(),
  note: text.optional(),
});
export type ManufacturerInput = z.infer<typeof manufacturerInputSchema>;

// --- Reprice payload ---------------------------------------------------------

/**
 * What a reprice screen submits: one row per product, each carrying the two
 * margins as typed. A blank margin is not zero — it means "leave the policy in
 * force alone", which the service resolves (it may be the product's own, or the
 * app default).
 */
export const repricePayloadSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        bulkMarginPct: z.string().optional(),
        retailMarginPct: z.string().optional(),
      }),
    )
    .max(5000),
});

export type RepricePayload = z.infer<typeof repricePayloadSchema>;
