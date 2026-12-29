"use client";

import { useActionState, useState } from "react";
import { useInitial } from "@/lib/use-initial";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { FormError } from "@/components/layout/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CALENDARS, LOCALES, PAPER_SIZES, STATEMENT_LAYOUTS, THEMES, TIMEZONES } from "../schema";
import { CURRENCY_CODES, getCurrency } from "@/lib/currencies";
import type { SettingsFormState } from "../actions";
import type { AppSettingsView } from "../service";

type Action = (
  state: SettingsFormState,
  formData: FormData,
) => Promise<SettingsFormState>;

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

export function PreferencesForm({
  action,
  initial: initialProp,
  mainLocked,
  canManage,
}: {
  action: Action;
  initial: AppSettingsView;
  /** Money has been recorded, so the main currency can no longer change. */
  mainLocked: boolean;
  canManage: boolean;
}) {
  // Saving revalidates this page, so the persisted settings arrive back as new
  // props while the form is still mounted. Seed once.
  const initial = useInitial(initialProp);
  const { dict, locale } = useI18n();
  const [mainCurrency, setMainCurrency] = useState(initial.mainCurrency);
  const currencyName = (code: string) => {
    const c = getCurrency(code);
    return `${c.code} — ${locale === "ar" ? c.nameAr : c.nameEn}`;
  };
  const t = dict.settings.preferences;
  const [state, formAction, pending] = useActionState<
    SettingsFormState,
    FormData
  >(action, {});

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <form action={formAction} className="space-y-6">
      <FormError>{formError}</FormError>
      {state.ok && (
        <p className="rounded-md border bg-muted px-3 py-2 text-sm text-success">
          {t.saved}
        </p>
      )}

      {/* --- Currencies --- */}
      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-medium">{t.sections.currencies}</legend>
        <input type="hidden" name="currenciesShown" value="1" />
        {mainLocked || !canManage ? (
          <p className="text-sm">
            {t.fields.mainCurrency}: <span className="font-medium">{currencyName(mainCurrency)}</span>
          </p>
        ) : (
          <Field
            id="mainCurrency"
            label={t.fields.mainCurrency}
            hint={t.hints.mainCurrency}
            error={err("mainCurrency")}
            className="max-w-sm"
          >
            <Select
              id="mainCurrency"
              name="mainCurrency"
              value={mainCurrency}
              onChange={(e) => setMainCurrency(e.target.value as typeof mainCurrency)}
            >
              {CURRENCY_CODES.map((c) => (
                <option key={c} value={c}>
                  {currencyName(c)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <div className="space-y-2">
          <p className="text-sm font-medium">{t.fields.otherCurrencies}</p>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {CURRENCY_CODES.filter((c) => c !== mainCurrency).map((c) => (
              <Label key={c} className="flex items-center gap-2 font-normal">
                <Checkbox
                  name="otherCurrencies"
                  value={c}
                  defaultChecked={initial.otherCurrencies.includes(c)}
                  disabled={!canManage}
                />
                {currencyName(c)}
              </Label>
            ))}
          </div>
          {err("otherCurrencies") ? (
            <p className="text-sm font-medium text-destructive">{err("otherCurrencies")}</p>
          ) : (
            <p className="text-sm text-muted-foreground">{t.hints.otherCurrencies}</p>
          )}
        </div>
      </fieldset>

      {/* --- Documents --- */}
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-medium">
          {t.sections.documents}
        </legend>
        <Field
          id="fiscalYearStartMonth"
          label={t.fields.fiscalYearStartMonth}
          hint={t.hints.fiscalYearStartMonth}
          error={err("fiscalYearStartMonth")}
        >
          <Select
            id="fiscalYearStartMonth"
            name="fiscalYearStartMonth"
            defaultValue={String(initial.fiscalYearStartMonth)}
            disabled={!canManage}
          >
            {MONTHS.map((m) => (
              <option key={m} value={m}>
                {t.months[m - 1]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          id="timezone"
          label={t.fields.timezone}
          hint={t.hints.timezone}
          error={err("timezone")}
        >
          <Select
            id="timezone"
            name="timezone"
            defaultValue={initial.timezone}
            disabled={!canManage}
          >
            {TIMEZONES.map((zone) => (
              <option key={zone} value={zone}>
                {zone.replace("_", " ")}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          id="weekStartDay"
          label={t.fields.weekStartDay}
          error={err("weekStartDay")}
        >
          <Select
            id="weekStartDay"
            name="weekStartDay"
            defaultValue={String(initial.weekStartDay)}
            disabled={!canManage}
          >
            {t.weekdays.map((name, day) => (
              <option key={day} value={day}>
                {name}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          id="statementLayout"
          label={t.fields.statementLayout}
          hint={t.hints.statementLayout}
          error={err("statementLayout")}
        >
          <Select
            id="statementLayout"
            name="statementLayout"
            defaultValue={initial.statementLayout}
            disabled={!canManage}
          >
            {STATEMENT_LAYOUTS.map((layout) => (
              <option key={layout} value={layout}>
                {t.statementLayouts[layout]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          id="documentPaperSize"
          label={t.fields.documentPaperSize}
          error={err("documentPaperSize")}
        >
          <Select
            id="documentPaperSize"
            name="documentPaperSize"
            defaultValue={initial.documentPaperSize}
            disabled={!canManage}
          >
            {PAPER_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          id="defaultTaxRate"
          label={t.fields.defaultTaxRate}
          error={err("defaultTaxRate")}
        >
          <Input
            id="defaultTaxRate"
            name="defaultTaxRate"
            inputMode="decimal"
            defaultValue={initial.defaultTaxRate}
            disabled={!canManage}
          />
        </Field>
        {/* The fallback pricing policy. A product with margins of its own
            overrides these; these are what a brand-new part starts from, so
            nobody has to fill in thousands of them by hand. */}
        <Field
          id="defaultBulkMarginPct"
          label={t.fields.defaultBulkMarginPct}
          error={err("defaultBulkMarginPct")}
        >
          <Input
            id="defaultBulkMarginPct"
            name="defaultBulkMarginPct"
            inputMode="decimal"
            defaultValue={initial.defaultBulkMarginPct}
            disabled={!canManage}
          />
        </Field>
        <Field
          id="defaultRetailMarginPct"
          label={t.fields.defaultRetailMarginPct}
          error={err("defaultRetailMarginPct")}
        >
          <Input
            id="defaultRetailMarginPct"
            name="defaultRetailMarginPct"
            inputMode="decimal"
            defaultValue={initial.defaultRetailMarginPct}
            disabled={!canManage}
          />
        </Field>
        <Label className="group/field flex items-center gap-2 sm:col-span-2">
          <Checkbox
            name="showTaxColumn"
            value="on"
            defaultChecked={initial.showTaxColumn}
            disabled={!canManage}
          />
          {t.fields.showTaxColumn}
        </Label>
        <Field
          id="invoiceFooterEn"
          label={t.fields.invoiceFooterEn}
          hint={t.hints.invoiceFooter}
          className="sm:col-span-2"
        >
          <Textarea
            id="invoiceFooterEn"
            name="invoiceFooterEn"
            rows={3}
            defaultValue={initial.invoiceFooterEn ?? ""}
            disabled={!canManage}
          />
        </Field>
        <Field
          id="invoiceFooterAr"
          label={t.fields.invoiceFooterAr}
          className="sm:col-span-2"
        >
          <Textarea
            id="invoiceFooterAr"
            name="invoiceFooterAr"
            rows={3}
            dir="rtl"
            defaultValue={initial.invoiceFooterAr ?? ""}
            disabled={!canManage}
          />
        </Field>
        <Field
          id="documentFooterEn"
          label={t.fields.documentFooterEn}
          hint={t.hints.documentFooter}
          className="sm:col-span-2"
        >
          <Input
            id="documentFooterEn"
            name="documentFooterEn"
            defaultValue={initial.documentFooterEn ?? ""}
            disabled={!canManage}
          />
        </Field>
        <Field
          id="documentFooterAr"
          label={t.fields.documentFooterAr}
          className="sm:col-span-2"
        >
          <Input
            id="documentFooterAr"
            name="documentFooterAr"
            dir="rtl"
            defaultValue={initial.documentFooterAr ?? ""}
            disabled={!canManage}
          />
        </Field>
      </fieldset>

      {/* --- Policy. These two flags are the reason this page exists: before
          Phase 2 they were literals in warehouses/service.ts and
          banking/service.ts. --- */}
      <fieldset className="space-y-4">
        <legend className="mb-2 text-sm font-medium">{t.sections.policy}</legend>
        <div className="space-y-1">
          <Label className="group/field flex items-center gap-2">
            <Checkbox
              name="allowNegativeStock"
              value="on"
              defaultChecked={initial.allowNegativeStock}
              disabled={!canManage}
            />
            {t.fields.allowNegativeStock}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t.hints.allowNegativeStock}
          </p>
        </div>
        <div className="space-y-1">
          <Label className="group/field flex items-center gap-2">
            <Checkbox
              name="allowOverdraft"
              value="on"
              defaultChecked={initial.allowOverdraft}
              disabled={!canManage}
            />
            {t.fields.allowOverdraft}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t.hints.allowOverdraft}
          </p>
        </div>
      </fieldset>

      {/* --- Alerts --- */}
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-medium">{t.sections.alerts}</legend>
        <Label className="group/field flex items-center gap-2 sm:col-span-2">
          <Checkbox
            name="lowStockAlertEnabled"
            value="on"
            defaultChecked={initial.lowStockAlertEnabled}
            disabled={!canManage}
          />
          {t.fields.lowStockAlertEnabled}
        </Label>
        <Field
          id="defaultPaymentTermsDays"
          label={t.fields.defaultPaymentTermsDays}
          hint={t.fields.defaultPaymentTermsDaysHint}
          error={err("defaultPaymentTermsDays")}
        >
          <Input
            id="defaultPaymentTermsDays"
            name="defaultPaymentTermsDays"
            inputMode="numeric"
            defaultValue={String(initial.defaultPaymentTermsDays)}
            disabled={!canManage}
          />
        </Field>
        <Field
          id="overdueInvoiceAlertDays"
          label={t.fields.overdueInvoiceAlertDays}
          error={err("overdueInvoiceAlertDays")}
        >
          <Input
            id="overdueInvoiceAlertDays"
            name="overdueInvoiceAlertDays"
            inputMode="numeric"
            defaultValue={String(initial.overdueInvoiceAlertDays)}
            disabled={!canManage}
          />
        </Field>
        <Field
          id="loanDueAlertDays"
          label={t.fields.loanDueAlertDays}
          error={err("loanDueAlertDays")}
        >
          <Input
            id="loanDueAlertDays"
            name="loanDueAlertDays"
            inputMode="numeric"
            defaultValue={String(initial.loanDueAlertDays)}
            disabled={!canManage}
          />
        </Field>
      </fieldset>

      {/* --- Branding. The switch governs the app SHELL only; documents always
          carry the company's identity (prisma/schema/settings.prisma). --- */}
      <fieldset className="space-y-4">
        <legend className="mb-2 text-sm font-medium">
          {t.sections.branding}
        </legend>
        <div className="space-y-1">
          <Label className="group/field flex items-center gap-2">
            <Checkbox
              name="useCompanyBranding"
              value="on"
              defaultChecked={initial.useCompanyBranding}
              disabled={!canManage}
            />
            {t.fields.useCompanyBranding}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t.hints.useCompanyBranding}
          </p>
        </div>
      </fieldset>

      {/* --- Defaults & retention --- */}
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-medium">
          {t.sections.defaults}
        </legend>
        <Field
          id="defaultLocale"
          label={t.fields.defaultLocale}
          hint={t.hints.defaultLocale}
          error={err("defaultLocale")}
        >
          <Select
            id="defaultLocale"
            name="defaultLocale"
            defaultValue={initial.defaultLocale}
            disabled={!canManage}
          >
            {LOCALES.map((code) => (
              <option key={code} value={code}>
                {t.locales[code]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          id="defaultTheme"
          label={t.fields.defaultTheme}
          error={err("defaultTheme")}
        >
          <Select
            id="defaultTheme"
            name="defaultTheme"
            defaultValue={initial.defaultTheme}
            disabled={!canManage}
          >
            {THEMES.map((code) => (
              <option key={code} value={code}>
                {t.themes[code]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          id="defaultCalendar"
          label={t.fields.defaultCalendar}
          hint={t.hints.defaultCalendar}
          error={err("defaultCalendar")}
        >
          <Select
            id="defaultCalendar"
            name="defaultCalendar"
            defaultValue={initial.defaultCalendar}
            disabled={!canManage}
          >
            {CALENDARS.map((code) => (
              <option key={code} value={code}>
                {t.calendars[code]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          id="documentCalendar"
          label={t.fields.documentCalendar}
          hint={t.hints.documentCalendar}
          error={err("documentCalendar")}
        >
          <Select
            id="documentCalendar"
            name="documentCalendar"
            defaultValue={initial.documentCalendar}
            disabled={!canManage}
          >
            {CALENDARS.map((code) => (
              <option key={code} value={code}>
                {t.calendars[code]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          id="auditRetentionMonths"
          label={t.fields.auditRetentionMonths}
          hint={t.hints.auditRetentionMonths}
          error={err("auditRetentionMonths")}
          className="sm:col-span-2"
        >
          <Input
            id="auditRetentionMonths"
            name="auditRetentionMonths"
            inputMode="numeric"
            defaultValue={String(initial.auditRetentionMonths)}
            disabled={!canManage}
          />
        </Field>
      </fieldset>

      {canManage && (
        <Button type="submit" disabled={pending}>
          {dict.common.save}
        </Button>
      )}
    </form>
  );
}
