import { z } from "zod";
import { CURRENCY_CODES } from "@/lib/currencies";

// Validation for the money module (exchange rates), shared by the Server Action
// (authoritative) and available to the client form. Error messages are short
// CODES the UI maps to localized strings (see money.errors).

// A positive decimal, as a string — rates are form-derived and become
// Prisma.Decimal in the service, the same convention every amount follows.
export const rate = z
  .string()
  .trim()
  .min(1, { message: "REQUIRED" })
  .regex(/^\d+(\.\d{1,6})?$/, { message: "INVALID_NUMBER" })
  .refine((v) => Number(v) > 0, { message: "OUT_OF_RANGE" });

// Which way round it was typed: so many to one of the main currency, or so much of
// the main currency to one. The number is kept as typed; the service turns it.
export const per = z.enum(["main", "currency"]);

const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { message: "INVALID_DATE" });

export const exchangeRateInputSchema = z.object({
  currency: z.enum(CURRENCY_CODES, { message: "REQUIRED" }),
  /** Cash when it is not said. */
  type: z.enum(["CASH", "BANK"]).optional(),
  // Optional: today (or none) means "from now". An earlier day backfills a
  // missed day from its start.
  effectiveFrom: isoDate.optional(),
  rate,
  per,
  note: z
    .string()
    .trim()
    .transform((v) => (v === "" ? undefined : v))
    .optional(),
});

export type ExchangeRateInput = z.infer<typeof exchangeRateInputSchema>;

/** The daily prompt: whichever of today's rates were filled in. */
export const dailyRatesSchema = z
  .array(
    z.object({
      currency: z.enum(CURRENCY_CODES, { message: "REQUIRED" }),
      type: z.enum(["CASH", "BANK"]),
      rate,
      per,
    }),
  )
  .min(1, { message: "REQUIRED" });

export type DailyRatesInput = z.infer<typeof dailyRatesSchema>;

/** The prompt's boxes as rows, leaving out the ones left empty. */
export function dailyRatesFormToRaw(formData: FormData) {
  const all = (key: string) => formData.getAll(key).map(String);
  const [currency, type, per] = [all("currency"), all("type"), all("per")];
  return all("rate")
    .map((rate, i) => ({ currency: currency[i], type: type[i], per: per[i], rate: rate.trim() }))
    .filter((row) => row.rate !== "");
}

// A correction says why. "Typo" is enough — but a number that replaces another
// one in the books without a word would be the one thing nobody can explain
// later.
export const exchangeRateCorrectionSchema = z.object({
  id: z.string().min(1),
  rate,
  per,
  note: z.string().trim().min(1, { message: "REQUIRED" }),
});

export type ExchangeRateCorrectionInput = z.infer<typeof exchangeRateCorrectionSchema>;

/** Read a rate submission out of FormData into the input shape. */
export function exchangeRateFormToRaw(formData: FormData) {
  const str = (key: string) => (formData.get(key) as string | null) ?? "";
  return {
    currency: str("currency"),
    type: str("type") || undefined,
    effectiveFrom: str("effectiveFrom") || undefined,
    rate: str("rate"),
    per: str("per"),
    note: str("note"),
  };
}
