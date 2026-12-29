import "server-only";
import { cache } from "react";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { command } from "@/lib/command";
import { enforce } from "@/lib/rbac/enforce";
import {
  SEQUENCES,
  USER_SEQUENCE_KEYS,
  isInternalSequence,
  backfillValue,
  fiscalYear,
  periodKeyFor,
  renderRef,
  type SequenceKey,
} from "@/lib/sequences";
import { diff } from "@/lib/audit";
import { decimalToString } from "@/lib/format";
import { DEFAULT_CURRENCY, DEFAULT_MAIN_CURRENCY } from "@/lib/currencies";
import type { Currency, SequenceReset, StatementLayout } from "@/lib/generated/prisma/client";
import { changeMainCurrency } from "./main-currency";
import type { SequenceInput, SettingsInput } from "./schema";

// Application policy (prisma/schema/settings.prisma). Addressed by a fixed id
// and written via upsert, so the first save creates it.
const APP_ID = "app";

/**
 * The serialized view every caller gets. `defaultTaxRate` is a string for the
 * same reason every other amount is: Decimal doesn't survive the server→client
 * boundary, and a settings object read by a page must be passable to a form.
 */
export type AppSettingsView = {
  /** False until the first-run setup is finished: /setup shows instead of the app. */
  setupComplete: boolean;
  /**
   * The books' currency. Every stored `*Main` value was worked out against it, so
   * it locks once any money is recorded (./main-currency.ts).
   */
  mainCurrency: Currency;
  /** What the company takes beside its main currency. Empty hides every currency box. */
  otherCurrencies: Currency[];
  fiscalYearStartMonth: number;
  /** IANA zone. Every reporting period boundary is computed in it. */
  timezone: string;
  /** 0 = Sunday … 6 = Saturday. Where a reporting week begins. */
  weekStartDay: number;
  /** One debit/credit table per currency, or the two sides as separate tables. */
  statementLayout: StatementLayout;
  defaultTaxRate: string;
  /** Fallback margins for products carrying none of their own (percent OVER cost). */
  defaultBulkMarginPct: string;
  defaultRetailMarginPct: string;
  invoiceFooterAr: string | null;
  invoiceFooterEn: string | null;
  documentFooterAr: string | null;
  documentFooterEn: string | null;
  showTaxColumn: boolean;
  documentPaperSize: string;
  allowNegativeStock: boolean;
  allowOverdraft: boolean;
  lowStockAlertEnabled: boolean;
  overdueInvoiceAlertDays: number;
  defaultPaymentTermsDays: number;
  loanDueAlertDays: number;
  useCompanyBranding: boolean;
  defaultLocale: string;
  defaultTheme: string;
  defaultCalendar: string;
  documentCalendar: string;
  mailEnabled: boolean;
  mailFromName: string | null;
  mailFromEmail: string | null;
  auditRetentionMonths: number;
};

/**
 * The values the app runs on when the row hasn't been seeded. Must match the
 * `@default`s in the schema: the app must never crash — or, worse, quietly
 * change behaviour — because settings weren't seeded.
 */
export const DEFAULT_SETTINGS: AppSettingsView = {
  setupComplete: false,
  mainCurrency: DEFAULT_MAIN_CURRENCY,
  otherCurrencies: [DEFAULT_CURRENCY],
  fiscalYearStartMonth: 1,
  timezone: "Africa/Tripoli",
  weekStartDay: 0,
  statementLayout: "COMBINED",
  defaultTaxRate: "0",
  defaultBulkMarginPct: "0",
  defaultRetailMarginPct: "0",
  invoiceFooterAr: null,
  invoiceFooterEn: null,
  documentFooterAr: null,
  documentFooterEn: null,
  showTaxColumn: true,
  documentPaperSize: "A4",
  allowNegativeStock: false,
  allowOverdraft: false,
  lowStockAlertEnabled: true,
  overdueInvoiceAlertDays: 1,
  defaultPaymentTermsDays: 30,
  loanDueAlertDays: 3,
  useCompanyBranding: true,
  defaultLocale: "ar",
  defaultTheme: "light",
  defaultCalendar: "gregorian",
  documentCalendar: "gregorian",
  mailEnabled: false,
  mailFromName: null,
  mailFromEmail: null,
  auditRetentionMonths: 24,
};

/**
 * Read the policy. cache()d per request — one query no matter how many guards
 * ask, the same shape as getCurrentUser().
 *
 * Deliberately carries NO enforce(): this is called from inside the stock and
 * cash guards (applyMovement, postTransaction), and gating it would mean a
 * clerk's own movement can't read the rule that governs it. It is configuration,
 * not user data. The /settings/preferences page and updateSettings are gated
 * instead.
 *
 * Also deliberately reads through the global client rather than a passed-in
 * `tx`: it is a pure read of a single unchanging row, so it doesn't need the
 * transaction's snapshot, and taking one would make it unusable from the many
 * call sites that have no tx to hand.
 */
export const getSettings = cache(async (): Promise<AppSettingsView> => {
  const row = await prisma.appSettings.findUnique({ where: { id: APP_ID } });
  if (!row) return DEFAULT_SETTINGS;
  // Dates are shown, numbered and exported on the company's clock, wherever the
  // server runs. Setting it here also picks up a change without a restart.
  if (process.env.TZ !== row.timezone) process.env.TZ = row.timezone;
  return {
    setupComplete: row.setupCompletedAt !== null,
    mainCurrency: row.mainCurrency,
    otherCurrencies: row.otherCurrencies,
    fiscalYearStartMonth: row.fiscalYearStartMonth,
    timezone: row.timezone,
    weekStartDay: row.weekStartDay,
    statementLayout: row.statementLayout,
    defaultTaxRate: decimalToString(row.defaultTaxRate),
    defaultBulkMarginPct: decimalToString(row.defaultBulkMarginPct),
    defaultRetailMarginPct: decimalToString(row.defaultRetailMarginPct),
    invoiceFooterAr: row.invoiceFooterAr,
    invoiceFooterEn: row.invoiceFooterEn,
    documentFooterAr: row.documentFooterAr,
    documentFooterEn: row.documentFooterEn,
    showTaxColumn: row.showTaxColumn,
    documentPaperSize: row.documentPaperSize,
    allowNegativeStock: row.allowNegativeStock,
    allowOverdraft: row.allowOverdraft,
    lowStockAlertEnabled: row.lowStockAlertEnabled,
    overdueInvoiceAlertDays: row.overdueInvoiceAlertDays,
    defaultPaymentTermsDays: row.defaultPaymentTermsDays,
    loanDueAlertDays: row.loanDueAlertDays,
    useCompanyBranding: row.useCompanyBranding,
    defaultLocale: row.defaultLocale,
    defaultTheme: row.defaultTheme,
    defaultCalendar: row.defaultCalendar,
    documentCalendar: row.documentCalendar,
    mailEnabled: row.mailEnabled,
    mailFromName: row.mailFromName,
    mailFromEmail: row.mailFromEmail,
    auditRetentionMonths: row.auditRetentionMonths,
  };
});

export class SettingsError extends Error {
  constructor(public readonly code: "CURRENCY_IN_USE") {
    super(code);
    this.name = "SettingsError";
  }
}

/** Whether an account holds, or somebody owes, anything in these currencies. */
async function holdsMoney(tx: Prisma.TransactionClient, currencies: Currency[]): Promise<boolean> {
  if (currencies.length === 0) return false;
  const where = { currency: { in: currencies }, balance: { not: 0 } };
  return (await tx.bankAccount.count({ where })) + (await tx.creditBalance.count({ where })) > 0;
}

const updateSettingsCmd = command({
  permission: "settings:manage",
  audit: { action: "settings.update", entityType: "AppSettings" },
  async handler(ctx, input: SettingsInput) {
    const data = toData(input);
    // The upsert means `before` is null on the very first save — `diff` handles
    // that and reports every field as a change, which is accurate.
    const before = await ctx.tx.appSettings.findUnique({ where: { id: APP_ID } });
    const main = before?.mainCurrency ?? DEFAULT_SETTINGS.mainCurrency;
    await changeMainCurrency(ctx.tx, main, input.mainCurrency ?? main);
    if (input.otherCurrencies) {
      const kept = input.otherCurrencies;
      const dropped = (before?.otherCurrencies ?? DEFAULT_SETTINGS.otherCurrencies).filter((c) => !kept.includes(c));
      if (await holdsMoney(ctx.tx, dropped)) throw new SettingsError("CURRENCY_IN_USE");
    }
    const after = await ctx.tx.appSettings.upsert({
      where: { id: APP_ID },
      update: data,
      create: { id: APP_ID, ...data },
    });

    ctx.audit({
      entityId: after.id,
      ...(diff(before, after) ?? {}),
    });
    ctx.emit({ type: "settings.updated", entityType: "AppSettings", entityId: after.id });
    return after;
  },
});

export function updateSettings(input: SettingsInput) {
  return updateSettingsCmd(input);
}

function toData(input: SettingsInput) {
  return {
    ...(input.mainCurrency && { mainCurrency: input.mainCurrency }),
    ...(input.otherCurrencies && {
      otherCurrencies: input.otherCurrencies.filter((c) => c !== input.mainCurrency),
    }),
    fiscalYearStartMonth: input.fiscalYearStartMonth,
    timezone: input.timezone,
    weekStartDay: input.weekStartDay,
    statementLayout: input.statementLayout,
    defaultTaxRate: new Prisma.Decimal(input.defaultTaxRate),
    defaultBulkMarginPct: new Prisma.Decimal(input.defaultBulkMarginPct),
    defaultRetailMarginPct: new Prisma.Decimal(input.defaultRetailMarginPct),
    invoiceFooterAr: input.invoiceFooterAr ?? null,
    invoiceFooterEn: input.invoiceFooterEn ?? null,
    documentFooterAr: input.documentFooterAr ?? null,
    documentFooterEn: input.documentFooterEn ?? null,
    showTaxColumn: input.showTaxColumn,
    documentPaperSize: input.documentPaperSize,
    allowNegativeStock: input.allowNegativeStock,
    allowOverdraft: input.allowOverdraft,
    lowStockAlertEnabled: input.lowStockAlertEnabled,
    overdueInvoiceAlertDays: input.overdueInvoiceAlertDays,
    defaultPaymentTermsDays: input.defaultPaymentTermsDays,
    loanDueAlertDays: input.loanDueAlertDays,
    useCompanyBranding: input.useCompanyBranding,
    defaultLocale: input.defaultLocale,
    defaultTheme: input.defaultTheme,
    defaultCalendar: input.defaultCalendar,
    documentCalendar: input.documentCalendar,
    auditRetentionMonths: input.auditRetentionMonths,
  } satisfies Prisma.AppSettingsUncheckedUpdateInput;
}

// ---------------------------------------------------------------------------
// Document numbering (spec §4.3). The catalog lives in lib/sequences.ts; this
// is the read + write for the admin screen at /settings/numbering.
// ---------------------------------------------------------------------------

export type SequenceListRow = {
  key: SequenceKey;
  labelEn: string;
  labelAr: string;
  prefix: string;
  padding: number;
  format: string;
  resetPeriod: SequenceReset;
  /** Read-only in the UI, shown so an admin can see where the series is. */
  nextValue: number;
  /** What the next document will actually be called, rendered now. */
  preview: string;
};

/**
 * Every declared series, in catalog order, with its live state. A series that
 * has never been used has no row yet — it shows its catalog defaults and a
 * preview backfilled from existing documents, which is exactly what it will get
 * the first time something calls `nextRef`.
 */
export async function listSequences(): Promise<SequenceListRow[]> {
  await enforce("settings:read");
  const { fiscalYearStartMonth } = await getSettings();
  const now = new Date();
  const year = fiscalYear(now, fiscalYearStartMonth);

  const stored = await prisma.documentSequence.findMany();
  const byKey = new Map(stored.map((row) => [row.key, row]));

  return Promise.all(
    USER_SEQUENCE_KEYS.map(async (key) => {
      const def = SEQUENCES[key];
      const row = byKey.get(key);
      const shape = {
        prefix: row?.prefix ?? def.prefix,
        padding: row?.padding ?? def.padding,
        format: row?.format ?? def.format,
        resetPeriod: row?.resetPeriod ?? def.resetPeriod,
        nextValue: row?.nextValue ?? 1,
        periodKey: row?.periodKey ?? null,
      };

      const period = periodKeyFor(shape.resetPeriod, now, fiscalYearStartMonth);
      const value = !row
        ? await backfillValue(prisma, key, shape, now, year)
        : period !== null && period !== shape.periodKey
          ? 1 // the stored counter belongs to a period that has ended
          : shape.nextValue;

      return {
        key,
        labelEn: def.labelEn,
        labelAr: def.labelAr,
        prefix: shape.prefix,
        padding: shape.padding,
        format: shape.format,
        resetPeriod: shape.resetPeriod,
        nextValue: value,
        preview: renderRef(shape, value, now, year),
      };
    }),
  );
}

const updateSequenceCmd = command({
  permission: "settings:manage",
  audit: { action: "sequence.update", entityType: "DocumentSequence" },
  async handler(ctx, { key, input }: { key: SequenceKey; input: SequenceInput }) {
    if (isInternalSequence(key)) throw new Error(`The ${key} series is internal and cannot be edited`);
    const def = SEQUENCES[key];
    const before = await ctx.tx.documentSequence.findUnique({ where: { key } });

    // Note what is NOT in `data`: nextValue. Rewinding a counter reissues
    // invoice numbers, which is a legal problem rather than a UX one, so it is
    // not writable from here at all — not even by a super admin.
    const data = {
      prefix: input.prefix,
      padding: input.padding,
      format: input.format,
      resetPeriod: input.resetPeriod,
    };

    const after = await ctx.tx.documentSequence.upsert({
      where: { key },
      update: data,
      // First edit of a never-used series: seed the counter from the documents
      // that already exist, exactly as `nextRef` would have.
      create: {
        key,
        labelEn: def.labelEn,
        labelAr: def.labelAr,
        ...data,
        nextValue: await backfillValue(ctx.tx, key, { ...data, nextValue: 1, periodKey: null }, new Date(), new Date().getFullYear()),
      },
    });

    ctx.audit({
      entityId: key,
      entityRef: after.prefix,
      ...(diff(before, after) ?? {}),
    });
    return after;
  },
});

export function updateSequence(key: SequenceKey, input: SequenceInput) {
  return updateSequenceCmd({ key, input });
}
