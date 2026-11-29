import { z } from "zod";
import { CURRENCY_CODES } from "@/lib/currencies";

// Validation for the money module (exchange rates), shared by the Server Action
// (authoritative) and available to the client form. Error messages are short
// CODES the UI maps to localized strings (see money.errors).

// A positive decimal, as a string — rates are form-derived and become
// Prisma.Decimal in the service, the same convention every amount follows.
// Six fraction digits, matching Decimal(18,6) on the column.
const rate = z
  .string()
  .trim()
  .min(1, { message: "REQUIRED" })
  .regex(/^\d+(\.\d{1,6})?$/, { message: "INVALID_NUMBER" })
  .refine((v) => Number(v) > 0, { message: "OUT_OF_RANGE" });

const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { message: "INVALID_DATE" });

export const exchangeRateInputSchema = z.object({
  currency: z.enum(CURRENCY_CODES, { message: "REQUIRED" }),
  // Optional: today (or none) means "from now". An earlier day backfills a
  // missed day from its start.
  effectiveFrom: isoDate.optional(),
  rateToBase: rate,
  // Cash is the street rate; bank (مصرف) is the transfer rate, USD only.
  type: z.enum(["CASH", "BANK"]).default("CASH"),
  note: z
    .string()
    .trim()
    .transform((v) => (v === "" ? undefined : v))
    .optional(),
});

// z.input: `type` is optional for callers (defaults to CASH).
export type ExchangeRateInput = z.input<typeof exchangeRateInputSchema>;

// A correction says why. "Typo" is enough — but a number that replaces another
// one in the books without a word would be the one thing nobody can explain
// later.
export const exchangeRateCorrectionSchema = z.object({
  id: z.string().min(1),
  rateToBase: rate,
  note: z.string().trim().min(1, { message: "REQUIRED" }),
});

export type ExchangeRateCorrectionInput = z.infer<typeof exchangeRateCorrectionSchema>;

/** Read a rate submission out of FormData into the input shape. */
export function exchangeRateFormToRaw(formData: FormData) {
  const str = (key: string) => (formData.get(key) as string | null) ?? "";
  return {
    currency: str("currency"),
    effectiveFrom: str("effectiveFrom") || undefined,
    rateToBase: str("rateToBase"),
    type: str("type") || "CASH",
    note: str("note"),
  };
}

// The daily prompt: a cash and a bank dollar rate, either of which may be left
// blank when it is already entered today — but not both.
const optionalRate = z
  .string()
  .trim()
  .transform((v) => (v === "" ? undefined : v))
  .pipe(rate.optional());

export const dailyRatesSchema = z
  .object({ cash: optionalRate.optional(), bank: optionalRate.optional() })
  .refine((v) => v.cash !== undefined || v.bank !== undefined, {
    message: "REQUIRED",
    path: ["cash"],
  });

export type DailyRatesInput = z.input<typeof dailyRatesSchema>;
