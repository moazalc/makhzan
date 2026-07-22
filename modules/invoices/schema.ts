import { z } from "zod";

// Validation for the invoices module (customer sales pipeline). Imported by
// Server Actions (authoritative) and available to client forms. Error messages
// are short CODES the UI maps to localized strings.

// Trim; empty string → "not provided".
const text = z
  .string()
  .trim()
  .transform((v) => (v === "" ? undefined : v));

// Required, strictly-positive quantity/amount (rejects "", "0", negatives).
const positive = z
  .string()
  .trim()
  .regex(/^\d+(\.\d+)?$/, { message: "INVALID_NUMBER" })
  .refine((v) => Number(v) > 0, { message: "MUST_BE_POSITIVE" });

// Required, non-negative money (a unit price may legitimately be 0).
const money = z
  .string()
  .trim()
  .regex(/^\d+(\.\d+)?$/, { message: "INVALID_NUMBER" });

// A percentage 0–100, defaulting to "0".
const pct = z
  .string()
  .trim()
  .regex(/^\d+(\.\d+)?$/, { message: "INVALID_NUMBER" })
  .refine((v) => Number(v) >= 0 && Number(v) <= 100, { message: "OUT_OF_RANGE" })
  .default("0");

const currency = z.enum(["LYD", "USD", "AED"]);

// --- Order ------------------------------------------------------------------

// A line references a catalog product (productId) OR is free-text (description
// only). `description` is always required — it's the snapshot label.
const orderLineSchema = z.object({
  productId: text.optional(),
  description: z.string().trim().min(1, { message: "REQUIRED" }),
  quantity: positive,
  unitPrice: money,
  discountPct: pct,
  taxRate: pct,
});

export const orderInputSchema = z.object({
  ref: text.optional(), // empty → auto "SO0001"
  customerId: z.string().min(1, { message: "REQUIRED" }),
  currency,
  date: text.optional(),
  note: text.optional(),
  lines: z.array(orderLineSchema).min(1, { message: "NO_LINES" }),
});
export type OrderInput = z.infer<typeof orderInputSchema>;

// --- Delivery ---------------------------------------------------------------

// Each pick: qty of a product from a specific warehouse. Several rows per
// product express split-across-warehouses. The service enforces that the total
// per product equals the invoiced quantity (all-at-once).
const deliveryLineSchema = z.object({
  productId: z.string().min(1, { message: "REQUIRED" }),
  warehouseId: z.string().min(1, { message: "REQUIRED" }),
  invoiceLineId: text.optional(),
  quantity: positive,
});

export const deliveryInputSchema = z.object({
  invoiceId: z.string().min(1, { message: "REQUIRED" }),
  note: text.optional(),
  lines: z.array(deliveryLineSchema).min(1, { message: "NO_LINES" }),
});
export type DeliveryInput = z.infer<typeof deliveryInputSchema>;

// --- Receipt (goods-in, PURCHASE side) --------------------------------------

// Each pick: qty of a product INTO a specific warehouse. Several rows per product
// express split-across-warehouses. The service enforces that the total per
// product equals the ordered quantity (all-at-once). Unit cost isn't taken from
// the form — it's derived from the PO line and fed into the weighted-average.
const receiptLineSchema = z.object({
  productId: z.string().min(1, { message: "REQUIRED" }),
  warehouseId: z.string().min(1, { message: "REQUIRED" }),
  orderLineId: text.optional(),
  quantity: positive,
});

export const receiptInputSchema = z.object({
  orderId: z.string().min(1, { message: "REQUIRED" }),
  note: text.optional(),
  lines: z.array(receiptLineSchema).min(1, { message: "NO_LINES" }),
});
export type ReceiptInput = z.infer<typeof receiptInputSchema>;

// --- Credit note (إشعار دائن) -----------------------------------------------

// Each pick credits part (or all) of ONE original invoice line, at the price
// that line was charged at — the amount is never typed, only the quantity.
// `warehouseId` is required per line when the goods physically came back; the
// service enforces that, since it depends on `returnToStock`.
export const creditNoteInputSchema = z.object({
  invoiceId: z.string().min(1, { message: "REQUIRED" }),
  returnToStock: z.boolean(),
  note: text.optional(),
  lines: z
    .array(
      z.object({
        invoiceLineId: z.string().min(1, { message: "REQUIRED" }),
        quantity: positive,
        warehouseId: text.optional(),
      }),
    )
    .min(1, { message: "NO_LINES" }),
});
export type CreditNoteInput = z.infer<typeof creditNoteInputSchema>;

// --- Vendor invoice validation -------------------------------------------------

// A vendor invoice is locked with the vendor's OWN invoice number transcribed in.
export const vendorInvoiceValidateSchema = z.object({
  vendorRef: z.string().trim().min(1, { message: "REQUIRED" }),
});
export type VendorInvoiceValidateInput = z.infer<typeof vendorInvoiceValidateSchema>;

// --- Payment ----------------------------------------------------------------

// One real cash movement split across the invoices it settles. Each
// allocation is a positive amount against a validated (unpaid) document. Reused
// for both customer receipts (money in) and vendor payments (money out).
export const paymentInputSchema = z.object({
  customerId: z.string().min(1, { message: "REQUIRED" }),
  accountId: z.string().min(1, { message: "REQUIRED" }),
  date: text.optional(),
  note: text.optional(),
  allocations: z
    .array(
      z.object({
        invoiceId: z.string().min(1, { message: "REQUIRED" }),
        amount: positive,
      }),
    )
    .min(1, { message: "NO_ALLOCATIONS" }),
});
export type PaymentInput = z.infer<typeof paymentInputSchema>;
