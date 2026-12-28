import { z } from "zod";

// Validation for the warehouses & stock module, imported by Server Actions
// (authoritative) and available to client forms. Error messages are short CODES
// the UI maps to localized strings (see warehouses.errors).

// Trim, and treat empty strings as "not provided".
const text = z
  .string()
  .trim()
  .transform((v) => (v === "" ? undefined : v));

// Optional non-negative decimal string. Empty → undefined; else must look numeric.
const numeric = text.optional().pipe(
  z
    .string()
    .regex(/^\d+(\.\d+)?$/, { message: "INVALID_NUMBER" })
    .optional(),
);

// A required, strictly-positive quantity (rejects "", "0", "0.00", negatives).
const positiveQty = z
  .string()
  .trim()
  .regex(/^\d+(\.\d+)?$/, { message: "INVALID_NUMBER" })
  .refine((v) => Number(v) > 0, { message: "MUST_BE_POSITIVE" });

// A required, non-empty note. Distinct from `text.optional()`: an adjustment
// asserts a number with no document behind it, so the sentence explaining it is
// the only evidence that will ever exist.
const requiredText = z
  .string()
  .trim()
  .min(1, { message: "REQUIRED" });

// --- Warehouse CRUD ---------------------------------------------------------

export const warehouseInputSchema = z
  .object({
    // ref optional: empty → auto-generated; a value is used as-is (unique).
    ref: text.optional(),
    name: text.optional(), // required (Arabic) — checked below
    nameEn: text.optional(),
    isDefault: z.boolean().default(false),
    addressLine1: text.optional(),
    addressLine2: text.optional(),
    city: text.optional(),
    state: text.optional(),
    country: text.optional(),
    note: text.optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.name) {
      ctx.addIssue({ code: "custom", path: ["name"], message: "REQUIRED" });
    }
  });

export type WarehouseInput = z.infer<typeof warehouseInputSchema>;

// --- Stock operations -------------------------------------------------------

// Receive stock into a warehouse (PURCHASE_IN, or INITIAL for an opening count).
export const receiveStockSchema = z.object({
  productId: z.string().min(1, { message: "REQUIRED" }),
  warehouseId: z.string().min(1, { message: "REQUIRED" }),
  quantity: positiveQty,
  unitCost: numeric, // cost per unit at this receipt, main currency — feeds valuation later
  initial: z.boolean().default(false), // true → INITIAL opening balance
  reason: text.optional(),
});
export type ReceiveStockInput = z.infer<typeof receiveStockSchema>;

// Manual correction: a signed delta applied to one (product, warehouse).
// Direction is stated, never inferred from the sign of the amount.
//
// The old form took one signed number, which put two decisions in one field:
// how much, and which way. Typing "3" where "-3" was meant did not remove three
// — it ADDED three, a six-unit error in the wrong direction with nothing to
// catch it. Here the amount is strictly positive (a negative one is refused
// rather than silently multiplied back into an increase) and the direction is
// its own required choice with no default, so it cannot be fallen through.
export const ADJUST_DIRECTIONS = ["INCREASE", "DECREASE"] as const;

export const adjustStockSchema = z.object({
  productId: z.string().min(1, { message: "REQUIRED" }),
  warehouseId: z.string().min(1, { message: "REQUIRED" }),
  direction: z.enum(ADJUST_DIRECTIONS, { message: "REQUIRED" }),
  quantity: positiveQty,
  reasonCode: z.enum(
    ["DAMAGE", "LOSS", "THEFT", "RECOUNT", "EXPIRY", "CORRECTION", "OPENING"],
    { message: "REQUIRED" },
  ),
  reason: requiredText,
});
export type AdjustStockInput = z.infer<typeof adjustStockSchema>;

// --- Transfers (Option A: one source → one destination, many lines) ---------

export const transferInputSchema = z
  .object({
    ref: text.optional(),
    fromWarehouseId: z.string().min(1, { message: "REQUIRED" }),
    toWarehouseId: z.string().min(1, { message: "REQUIRED" }),
    note: text.optional(),
    lines: z
      .array(
        z.object({
          productId: z.string().min(1, { message: "REQUIRED" }),
          quantity: positiveQty,
        }),
      )
      .min(1, { message: "NO_LINES" }),
  })
  .superRefine((data, ctx) => {
    if (data.fromWarehouseId && data.fromWarehouseId === data.toWarehouseId) {
      ctx.addIssue({
        code: "custom",
        path: ["toWarehouseId"],
        message: "SAME_WAREHOUSE",
      });
    }
    // A product may only appear once per transfer — merge upstream if needed.
    const seen = new Set<string>();
    data.lines.forEach((line, i) => {
      if (seen.has(line.productId)) {
        ctx.addIssue({
          code: "custom",
          path: ["lines", i, "productId"],
          message: "DUPLICATE_PRODUCT",
        });
      }
      seen.add(line.productId);
    });
  });
export type TransferInput = z.infer<typeof transferInputSchema>;

/** Read a warehouse submission out of FormData into the schema's input shape. */
export function warehouseFormToRaw(formData: FormData) {
  const str = (key: string) => (formData.get(key) as string | null) ?? "";
  // A ref left equal to the suggested value means the user accepted the
  // pre-filled suggestion rather than typing their own — treat it as unset
  // so the service consumes the sequence instead of reusing the same
  // peeked string forever.
  const ref = str("ref").trim();
  const refSuggested = str("refSuggested").trim();
  return {
    ref: ref && ref === refSuggested ? "" : ref,
    name: str("name"),
    nameEn: str("nameEn"),
    isDefault: formData.get("isDefault") === "on",
    addressLine1: str("addressLine1"),
    addressLine2: str("addressLine2"),
    city: str("city"),
    state: str("state"),
    country: str("country"),
    note: str("note"),
  };
}
