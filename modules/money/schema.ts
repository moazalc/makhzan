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
  effectiveFrom: isoDate,
  rateToBase: rate,
  note: z
    .string()
    .trim()
    .transform((v) => (v === "" ? undefined : v))
    .optional(),
});

export type ExchangeRateInput = z.infer<typeof exchangeRateInputSchema>;

/** Read a rate submission out of FormData into the input shape. */
export function exchangeRateFormToRaw(formData: FormData) {
  const str = (key: string) => (formData.get(key) as string | null) ?? "";
  return {
    currency: str("currency"),
    effectiveFrom: str("effectiveFrom"),
    rateToBase: str("rateToBase"),
    note: str("note"),
  };
}
