import { z } from "zod";
import { CURRENCY_CODES } from "@/lib/currencies";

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

const currency = z.enum(CURRENCY_CODES);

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
  // The rate INTO base currency, frozen on the document. Optional: absent means
  // "use the rate on file for the document's date", which is what the form
  // prefills anyway. Present means the deal was struck at a negotiated rate,
  // which is the normal case for an import business.
  exchangeRate: text.optional(),
  date: text.optional(),
  note: text.optional(),
  // Whole-document discount, applied on top of each line's own discount.
  discountPct: pct,
  lines: z.array(orderLineSchema).min(1, { message: "NO_LINES" }),
});
export type OrderInput = z.infer<typeof orderInputSchema>;

// --- Counter sale -----------------------------------------------------------

// A walk-in sale: invoice, deliver and take the cash, all at once.
//
// It is NOT an order input with extras. There is no order — the customer is
// standing at the counter with the parts in his hand — and there is no
// `customerId`, because the party is decided by the service, not by the form:
// letting a screen name the party is how a counter sale eventually gets booked
// against a real account and left unpaid.
export const counterSaleSchema = z.object({
  // Required, and deliberately so: the goods leave a SPECIFIC shelf, and a
  // default would quietly drain the wrong warehouse in a two-branch shop.
  warehouseId: z.string().min(1, { message: "REQUIRED" }),
  // The drawer the cash goes into.
  accountId: z.string().min(1, { message: "REQUIRED" }),
  currency,
  // How the customer pays (Phase 1c, Decision 7): CASH prices the USD-listed
  // parts at the cash rate, BANK (a transfer, مصرف) at today's bank rate. No
  // default — the two give different dinar prices, so the counter must say.
  rateType: z.enum(["CASH", "BANK"], { message: "REQUIRED" }),
  // The bank rate the screen priced the parts at. On a transfer the server
  // refuses with BANK_RATE_CHANGED if it would use another one.
  shownRate: text.optional(),
  exchangeRate: text.optional(),
  date: text.optional(),
  note: text.optional(),
  discountPct: pct,
  // Who it was, if he said. See the note on Invoice.walkInName.
  walkInName: text.optional(),
  walkInPhone: text.optional(),
  lines: z.array(orderLineSchema).min(1, { message: "NO_LINES" }),
});
export type CounterSaleInput = z.infer<typeof counterSaleSchema>;

// Taking a counter sale back. Mirrors the credit-note input, minus the choice
// the counter is not allowed to make: there is no "leave it as a credit"
// option, so the account the cash comes out of is required rather than
// optional.
export const counterRefundSchema = z.object({
  invoiceId: z.string().min(1, { message: "REQUIRED" }),
  accountId: z.string().min(1, { message: "REQUIRED" }),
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
export type CounterRefundInput = z.infer<typeof counterRefundSchema>;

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

// The one-screen return: the same lines, plus its date and whatever cash goes
// back on the spot. An empty `refundAccountId` or `refundAmount` means none —
// the rest stays as credit on the party's account.
export const returnInputSchema = creditNoteInputSchema.extend({
  date: text.optional(),
  refundAccountId: text.optional(),
  refundAmount: text.optional(),
  externalRef: text.optional(),
});
export type ReturnInput = z.infer<typeof returnInputSchema>;

// A cash refund against a validated SALE credit note. `amount` is in the credit
// note's currency; the service caps it at the customer credit still owed and
// rejects an account in a different currency.
export const refundInputSchema = z.object({
  creditNoteId: z.string().min(1, { message: "REQUIRED" }),
  accountId: z.string().min(1, { message: "REQUIRED" }),
  amount: positive,
  date: text.optional(),
  note: text.optional(),
  externalRef: text.optional(),
});
export type RefundInput = z.infer<typeof refundInputSchema>;

// --- Landed costs (تكاليف الاستيراد) -----------------------------------------

// A strictly-positive rate. Defaults to "1" so a cost row quoted in the base
// currency needs no rate at all; `resolveRate` in lib/fx.ts still rejects a
// mismatched pair that arrives with 1, since converting at 1 would be a silent
// lie — a $1,000 freight bill recorded as 1,000 dinars.
const rate = z
  .string()
  .trim()
  .regex(/^\d+(\.\d+)?$/, { message: "INVALID_NUMBER" })
  .refine((v) => Number(v) > 0, { message: "MUST_BE_POSITIVE" })
  .default("1");

// One cost on the shipment. `amount` is what was quoted, in `currency`;
// `exchangeRate` converts it into BASE currency (Phase 3.5). Zero is allowed — a
// cost line placeheld at 0 until the bill lands is legitimate, and it simply
// contributes nothing to the multiplier.
const landedCostLineSchema = z.object({
  label: z.string().trim().min(1, { message: "REQUIRED" }),
  categoryId: z.string().min(1, { message: "REQUIRED" }),
  amount: money,
  currency,
  exchangeRate: rate,
});

export const landedCostInputSchema = z.object({
  invoiceId: z.string().min(1, { message: "REQUIRED" }),
  containerNo: text.optional(), // رقم الحاوية
  date: text.optional(),
  note: text.optional(),
  lines: z.array(landedCostLineSchema).min(1, { message: "NO_LINES" }),
});
export type LandedCostInput = z.infer<typeof landedCostInputSchema>;

// A payment against a landed-cost document: one settlement per COST on the
// shipment, because that is how they are actually paid — the sea freight in
// dollars from the dollar account, the customs in dinars from the dinar account,
// the agent's fee onto the vendor's آجل because they fronted it.
//
// `amount` is in that LINE's own currency. There is deliberately NO rate: the
// line's frozen rate is the only one that may be used, so a payer cannot restate
// a cost that has already gone into stock.
export const landedCostSettlementSchema = z.object({
  landedCostLineId: z.string().min(1, { message: "REQUIRED" }),
  amount: positive,
  // CASH needs an account; VENDOR posts to the invoice vendor's آجل instead.
  method: z.enum(["CASH", "VENDOR"]),
  accountId: text.optional(),
});
export type LandedCostSettlementInput = z.infer<typeof landedCostSettlementSchema>;

export const landedCostPaymentSchema = z.object({
  landedCostId: z.string().min(1, { message: "REQUIRED" }),
  date: text.optional(),
  note: text.optional(),
  // The bank's reference (or SWIFT) for the cash legs. One per payment: the
  // dialog takes one slip, and a cost paid onto the vendor's آجل has none.
  externalRef: text.optional(),
  settlements: z
    .array(landedCostSettlementSchema)
    .min(1, { message: "REQUIRED" }),
});
export type LandedCostPaymentInput = z.infer<typeof landedCostPaymentSchema>;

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
  // Rate from the INVOICE's currency into the paying ACCOUNT's currency.
  // Required by the service only when the two differ (Phase 3.5 §3.5.7 — a USD
  // invoice became payable from an LYD account here).
  rate: text.optional(),
  // How a USD debt paid in dinars was paid (Phase 1c): CASH or BANK (a
  // transfer). When it applies the server reads that type's rate from the
  // table and ignores `rate`; elsewhere it is ignored.
  rateType: z.enum(["CASH", "BANK"]).optional(),
  // The bank rate the screen showed. On a transfer the server refuses with
  // BANK_RATE_CHANGED if it would use another one.
  shownRate: text.optional(),
  date: text.optional(),
  note: text.optional(),
  /** The bank's reference (or SWIFT) for this movement — what we RECORD, not issue. */
  externalRef: text.optional(),
  allocations: z
    .array(
      z.object({
        invoiceId: z.string().min(1, { message: "REQUIRED" }),
        amount: positive,
        // Whatever this payment leaves open on the invoice is let off as a
        // late discount (#21), in the same transaction. Needs invoices:discount.
        discountRest: z.boolean().optional(),
      }),
    )
    .min(1, { message: "NO_ALLOCATIONS" }),
});
export type PaymentInput = z.infer<typeof paymentInputSchema>;

// A late discount on an issued sale invoice (#21). `amount` is what comes off,
// in the invoice's currency; `pct` is kept only as the record of how it was
// entered (a percentage of the invoice total).
export const discountInputSchema = z.object({
  invoiceId: z.string().min(1, { message: "REQUIRED" }),
  amount: positive,
  pct: text.optional(),
  date: text.optional(),
  note: text.optional(),
});
export type DiscountInput = z.infer<typeof discountInputSchema>;
