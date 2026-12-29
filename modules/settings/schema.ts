import { z } from "zod";
import { CURRENCY_CODES } from "@/lib/currencies";

// Validation for the application preferences form, shared by the Server Action
// (authoritative) and the client form. Error messages are short CODES the UI
// maps to localized strings (see settings.preferences.errors).

// Trim, and treat empty strings as "not provided".
const text = z
  .string()
  .trim()
  .transform((v) => (v === "" ? undefined : v));

// Checkbox semantics: an unchecked box submits nothing at all, so absence is
// false rather than "leave unchanged".
const flag = z
  .union([z.literal("on"), z.literal("true"), z.literal("false"), z.undefined()])
  .transform((v) => v === "on" || v === "true");

/** A non-negative integer arriving as a form string. */
const count = (max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, "INVALID_NUMBER")
    .transform(Number)
    .refine((n) => n <= max, "OUT_OF_RANGE");

/**
 * A margin percentage arriving as a form string.
 *
 * Deliberately looser than `defaultTaxRate`, which caps at 100: a margin is a
 * markup OVER cost, so 200% (selling at three times cost) is an ordinary
 * number, and a negative one is a real decision — clearing dead stock below
 * cost. The cap that does exist is the column's: DECIMAL(6,3) holds up to
 * 999.999, and a value past that is a typo, not a pricing strategy.
 */
const marginPct = z
  .string()
  .trim()
  .regex(/^-?\d{1,3}(\.\d{1,3})?$/, "INVALID_NUMBER");

export const LOCALES = ["ar", "en"] as const;
export const THEMES = ["light", "dark"] as const;
export const PAPER_SIZES = ["A4", "A5"] as const;
export const STATEMENT_LAYOUTS = ["COMBINED", "SPLIT"] as const;
export const CALENDARS = ["gregorian", "hijri", "dual"] as const;

/**
 * The zones offered in the settings form. A curated list, not the full IANA
 * database: this is a single-company app and an owner picking their own clock
 * from 400 entries is worse than picking from the dozen their business could
 * plausibly sit in. The validator still accepts any real IANA zone, so a
 * seeded or hand-set value outside this list keeps working.
 */
export const TIMEZONES = [
  "Africa/Tripoli",
  "Africa/Tunis",
  "Africa/Cairo",
  "Africa/Algiers",
  "Africa/Casablanca",
  "Africa/Khartoum",
  "Asia/Amman",
  "Asia/Beirut",
  "Asia/Damascus",
  "Asia/Dubai",
  "Asia/Istanbul",
  "Asia/Riyadh",
  "Europe/London",
  "Europe/Paris",
  "Europe/Rome",
  "UTC",
] as const;

/**
 * An IANA zone name the runtime actually knows.
 *
 * Validated by asking Intl rather than by pattern, because the failure mode is
 * not cosmetic: an unknown zone makes `Intl.DateTimeFormat` throw, so every
 * report would 500 instead of showing a slightly wrong month. A bare offset
 * like "+02:00" is rejected for the same reason it is wrong — it carries no
 * DST history, so it would silently give bad boundaries for any business that
 * ever changes its clocks.
 */
export const ianaTimezone = z
  .string()
  .trim()
  .min(1, "REQUIRED")
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone: value });
      // Intl accepts a bare "UTC" and some offset spellings; require the
      // Region/City shape that actually carries rules.
      return /^[A-Za-z]+\/[A-Za-z0-9_+-]+(\/[A-Za-z0-9_+-]+)?$/.test(value) || value === "UTC";
    } catch {
      return false;
    }
  }, "INVALID_TIMEZONE");

/** 0 = Sunday … 6 = Saturday, as a form string. */
export const weekStartDay = z
  .string()
  .trim()
  .regex(/^[0-6]$/, "OUT_OF_RANGE")
  .transform(Number);

export const settingsInputSchema = z.object({
  // Left out by a form that does not show them, which leaves them as they are.
  otherCurrencies: z.array(z.enum(CURRENCY_CODES)).optional(),
  // Only offered until the first money is recorded; the service refuses it after.
  mainCurrency: z.enum(CURRENCY_CODES).optional(),
  // documents
  fiscalYearStartMonth: z
    .string()
    .trim()
    .regex(/^([1-9]|1[0-2])$/, "OUT_OF_RANGE")
    .transform(Number),
  timezone: ianaTimezone,
  weekStartDay,
  statementLayout: z.enum(STATEMENT_LAYOUTS),
  // Money-shaped, so it stays a string to the boundary and becomes Decimal in
  // the service — same rule as every other amount in the app.
  defaultTaxRate: z
    .string()
    .trim()
    .regex(/^\d{1,3}(\.\d{1,3})?$/, "INVALID_NUMBER")
    .refine((v) => Number(v) <= 100, "OUT_OF_RANGE"),
  // Margins are percentages OVER cost, so unlike a tax rate they may exceed
  // 100 (a part sold at three times cost is a 200% margin, not an error) and
  // may go negative (clearing stock under cost is a decision someone makes).
  defaultBulkMarginPct: marginPct,
  defaultRetailMarginPct: marginPct,
  invoiceFooterAr: text.optional(),
  invoiceFooterEn: text.optional(),
  documentFooterAr: text.optional(),
  documentFooterEn: text.optional(),
  showTaxColumn: flag,
  documentPaperSize: z.enum(PAPER_SIZES),

  // policy
  allowNegativeStock: flag,
  allowOverdraft: flag,

  // alerts
  lowStockAlertEnabled: flag,
  overdueInvoiceAlertDays: count(365),
  defaultPaymentTermsDays: count(365),
  loanDueAlertDays: count(365),

  // branding. Governs the app SHELL only — printed documents always carry the
  // company's identity, whatever this says.
  useCompanyBranding: flag,

  // localization defaults
  defaultLocale: z.enum(LOCALES),
  defaultTheme: z.enum(THEMES),
  // What a user with no preference of their own sees.
  defaultCalendar: z.enum(CALENDARS),
  // What a CUSTOMER sees. Independent of the above on purpose: an office can
  // read Hijri on screen while its invoices stay Gregorian, or the reverse.
  documentCalendar: z.enum(CALENDARS),

  // retention. A floor of 1 month, because 0 would mean "delete the audit log
  // nightly", which is not a retention policy but a cover-up.
  auditRetentionMonths: count(240).refine((n) => n >= 1, "OUT_OF_RANGE"),
});

export type SettingsInput = z.infer<typeof settingsInputSchema>;

/** Read a preferences submission out of FormData into the input shape. */
export function settingsFormToRaw(formData: FormData) {
  const str = (key: string) => (formData.get(key) as string | null) ?? "";
  const box = (key: string) =>
    (formData.get(key) as string | null) ?? undefined;
  return {
    otherCurrencies: formData.has("currenciesShown") ? formData.getAll("otherCurrencies") : undefined,
    mainCurrency: str("mainCurrency") || undefined,
    fiscalYearStartMonth: str("fiscalYearStartMonth"),
    timezone: str("timezone"),
    weekStartDay: str("weekStartDay"),
    statementLayout: str("statementLayout"),
    defaultTaxRate: str("defaultTaxRate"),
    defaultBulkMarginPct: str("defaultBulkMarginPct"),
    defaultRetailMarginPct: str("defaultRetailMarginPct"),
    invoiceFooterAr: str("invoiceFooterAr"),
    invoiceFooterEn: str("invoiceFooterEn"),
    documentFooterAr: str("documentFooterAr"),
    documentFooterEn: str("documentFooterEn"),
    showTaxColumn: box("showTaxColumn"),
    documentPaperSize: str("documentPaperSize"),
    allowNegativeStock: box("allowNegativeStock"),
    allowOverdraft: box("allowOverdraft"),
    lowStockAlertEnabled: box("lowStockAlertEnabled"),
    overdueInvoiceAlertDays: str("overdueInvoiceAlertDays"),
    defaultPaymentTermsDays: str("defaultPaymentTermsDays"),
    loanDueAlertDays: str("loanDueAlertDays"),
    useCompanyBranding: box("useCompanyBranding"),
    defaultLocale: str("defaultLocale"),
    defaultTheme: str("defaultTheme"),
    defaultCalendar: str("defaultCalendar"),
    documentCalendar: str("documentCalendar"),
    auditRetentionMonths: str("auditRetentionMonths"),
  };
}

// --- Document numbering (§4.3) ----------------------------------------------

export const RESET_PERIODS = ["NEVER", "YEARLY", "MONTHLY"] as const;

export const sequenceInputSchema = z.object({
  prefix: z.string().trim().max(12, "TOO_LONG"),
  padding: z
    .string()
    .trim()
    .regex(/^\d+$/, "INVALID_NUMBER")
    .transform(Number)
    .refine((n) => n >= 1 && n <= 12, "OUT_OF_RANGE"),
  // {SEQ} is what makes a template a sequence; without it every document would
  // be called the same thing and the @unique would reject the second one.
  format: z
    .string()
    .trim()
    .min(1, "REQUIRED")
    .refine((v) => v.includes("{SEQ}"), "SEQ_REQUIRED"),
  resetPeriod: z.enum(RESET_PERIODS),
});

export type SequenceInput = z.infer<typeof sequenceInputSchema>;

export function sequenceFormToRaw(formData: FormData) {
  const str = (key: string) => (formData.get(key) as string | null) ?? "";
  return {
    prefix: str("prefix"),
    padding: str("padding"),
    format: str("format"),
    resetPeriod: str("resetPeriod"),
  };
}
